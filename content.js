/**
 * content.js — Beast Academy Mastery Tracker
 * Isolated-world content script: runs on every Beast Academy page and
 * activates only on chapter-level progress pages.
 *
 * Architecture overview
 * ─────────────────────
 *  ┌─────────────────┐   CustomEvent    ┌──────────────────┐
 *  │  content.js     │ ──────────────►  │  page_extract.js │  (MAIN world)
 *  │  (isolated)     │ ◄────────────── │  React fiber walk│
 *  └─────────────────┘                 └──────────────────┘
 *        │ falls back to REST API if fiber extraction fails
 *        ▼
 *  BA REST endpoints (getBlocks / getBlockResults)
 *
 * What it injects (only on /parent/students/{id}/progress/{level}/{chapter})
 * ──────────────────────────────────────────────────────────────────────────
 *  • "Mastery" group header spanning the three new columns
 *  • Status dot  — colour-coded mastery level per lesson
 *  • Avg score   — average of last N completed attempts
 *  • Best Time   — fastest attempt at or above the mastery threshold
 *                  (shows best below-threshold time in red/orange/yellow
 *                   when no mastery-qualifying attempt exists)
 *  • Progress bar summary row below the table
 */

'use strict';

(function () {

  // ── Constants ────────────────────────────────────────────────────────────────

  const VERSION       = '0.28';
  const INJECTED_ATTR = 'data-ba-injected';

  // CustomEvent channel shared with page_extract.js
  const FIBER_REQ_EVENT  = '__ba_ext_fiber_req__';
  const FIBER_RESP_EVENT = '__ba_ext_fiber_resp__';

  // BA REST endpoints — used only when fiber extraction fails
  const API_BLOCKS_URL  = 'https://beastacademy.com/api/report/getBlocks';
  const API_RESULTS_URL = 'https://beastacademy.com/api/report/getBlockResults';

  /**
   * Maps BA URL level index (1–5) → ordered array of chapter IDs.
   * Array index = chapterIndex - 1.
   */
  const CHAPTER_MAP = {
    L1: ['78','79','80','81','82','83','84','85','86','87','88','89'],
    L2: ['64','65','66','67','68','69','70','71','72','73','74','75'],
    L3: [ '1', '2', '3', '4', '5', '6', '7', '8', '9','10','11','12'],
    L4: ['14','15','16','17','18','19','20','21','22','23','24','25'],
    L5: ['52','53','54','55','56','57','58','59','60','61','62','63'],
  };

  // ── Logging ──────────────────────────────────────────────────────────────────

  const LOG = (...a) => console.log(`[BA Mastery v${VERSION}]`, ...a);
  const ERR = (...a) => console.error(`[BA Mastery v${VERSION}]`, ...a);

  // ── User settings ────────────────────────────────────────────────────────────
  // Defaults match the popup UI defaults. Overwritten by loadSettings() each run.

  let MASTERY_THRESH = 0.85; // fraction — avg score required to count as mastered
  let MIN_ATTEMPTS   = 3;    // completed attempts needed before status is finalised
  let LAST_N         = 3;    // number of most-recent completed attempts to average

  function loadSettings() {
    return new Promise(resolve => {
      try {
        chrome.storage.sync.get({ masteryPct: 85, lastN: 3, minAttempts: 3 }, s => {
          MASTERY_THRESH = (s.masteryPct || 85) / 100;
          LAST_N         = s.lastN        || 3;
          MIN_ATTEMPTS   = s.minAttempts  || 3;
          resolve();
        });
      } catch (_) {
        resolve(); // outside extension context (e.g. unit tests)
      }
    });
  }

  // ── URL guards ───────────────────────────────────────────────────────────────

  /**
   * Returns true ONLY for chapter-level progress pages:
   *   /parent/students/{id}/progress/{level}/{chapter}
   *
   * Rejected patterns:
   *   /progress/2          — level overview (only one number after /progress/)
   *   /progress/2/7/1231   — lesson detail  (third numeric segment)
   *   /progress/2/7/       — trailing-slash variant of the above
   */
  function isChapterProgressUrl(url) {
    return (
       /\/parent\/students\/\d+\/progress\/\d+\/\d+(?:[?#]|$)/.test(url) &&
      !/\/parent\/students\/\d+\/progress\/\d+\/\d+\//.test(url)
    );
  }

  /**
   * Parses a chapter progress URL into its component IDs.
   * Returns null for any URL that does not match.
   */
  function parseProgressUrl(url) {
    if (!isChapterProgressUrl(url)) return null;
    const m = url.match(/\/parent\/students\/(\d+)\/progress\/(\d+)\/(\d+)/);
    return m ? { studentId: +m[1], levelIndex: +m[2], chapterIndex: +m[3] } : null;
  }

  /** Converts level + chapter indices to the BA chapter ID used by the API. */
  function resolveChapterId({ levelIndex, chapterIndex }) {
    const list = CHAPTER_MAP['L' + levelIndex];
    if (!list) return null;
    const id = list[chapterIndex - 1];
    return id ? +id : null;
  }

  // ── Data fetching ────────────────────────────────────────────────────────────

  /**
   * Fast path: asks page_extract.js (running in the MAIN world) to read
   * student data directly from React's fiber tree. BA has already loaded
   * all this data to render the table — no extra HTTP requests needed.
   *
   * Falls back to null on timeout or error; caller then uses fetchFromApi().
   */
  function fetchFromFiber(studentId) {
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        document.removeEventListener(FIBER_RESP_EVENT, onResp);
        LOG('⚠ Fiber extraction timed out — falling back to REST API');
        resolve(null);
      }, 2000);

      function onResp(e) {
        clearTimeout(timer);
        document.removeEventListener(FIBER_RESP_EVENT, onResp);
        const { ok, byBlockNumber, setListMap, error } = e.detail || {};
        if (!ok) { LOG('⚠ Fiber extraction failed:', error); resolve(null); return; }
        LOG(`✓ Fiber extraction succeeded (${Object.keys(byBlockNumber).length} blocks)`);
        resolve({ byBlockNumber, setListMap });
      }

      document.addEventListener(FIBER_RESP_EVENT, onResp);
      document.dispatchEvent(new CustomEvent(FIBER_REQ_EVENT, { detail: { studentId } }));
    });
  }

  /** Thin wrapper around BA's JSON POST endpoints. */
  async function apiFetch(url, body) {
    const r = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  /**
   * Slow path: fetches block metadata + student results via BA's REST API.
   * Called only when fiber extraction fails (e.g. after a BA front-end refactor).
   */
  async function fetchFromApi(chapterId, studentId) {
    LOG('⚠ Falling back to REST API (2 HTTP requests)');
    const [blocks, results] = await Promise.all([
      apiFetch(API_BLOCKS_URL,  { chapterIDs: [chapterId] }),
      apiFetch(API_RESULTS_URL, { chapterID: chapterId, studentIDs: [studentId] }),
    ]);

    const setListMap = {};
    for (const ch of Object.values(blocks.chapters ?? {}))
      for (const b of ch.blocks ?? []) setListMap[b.id] = b;

    const byBlockNumber = results?.students?.[String(studentId)]?.byBlockNumber ?? {};
    return { byBlockNumber, setListMap };
  }

  // ── Scoring ──────────────────────────────────────────────────────────────────

  /**
   * Fraction of problems answered correctly on the first try.
   * Used for standard (non-rote) lesson attempts.
   */
  function simpleCorrectRate(problems) {
    if (!problems?.length) return 0;
    return problems.filter(q => q.outcome === 'correct' && (q.trials || []).length === 1).length
           / problems.length;
  }

  /**
   * Score for rote / fill-drill attempts (setNumber === "G").
   * Uses numCorrect / total trials, adjusted by star rating for fillDrill types.
   */
  function roteCorrectRate(attempt, setListMap) {
    const resultType = setListMap[attempt.objectID]?.setList?.resultType;
    const prob       = attempt.progress?.problems?.[0];
    if (!prob) return 0;
    const numCorrect = prob.customState?.numCorrect ?? 0;
    const total      = prob.trials?.length ?? 0;
    const base       = total > 0 ? numCorrect / total : 0;
    if (resultType === 'fillDrill')
      return ({ 3: base, 2: 0.8, 1: 0.7 })[attempt.stars ?? 0] ?? 0.6;
    return base;
  }

  /** Returns a 0–1 score for a single attempt. */
  function scoreAttempt(attempt, setListMap) {
    return attempt.setNumber === 'G'
      ? roteCorrectRate(attempt, setListMap)
      : simpleCorrectRate(attempt.progress?.problems ?? []);
  }

  /**
   * Builds a map of blockId → lesson metrics consumed by fillRow().
   *
   * Each entry contains:
   *   avgScore             {number|null}  avg of last LAST_N completed attempts
   *   count                {number}       total completed attempts
   *   status               {string}       'none' | 'progress' | 'mastered' | 'needswork'
   *   bestTime             {number|null}  fastest qualifying time (score ≥ threshold), seconds
   *   bestTimeBelowMastery {number|null}  fastest non-qualifying time, seconds
   *   bestScoreBelowMastery{number|null}  score of bestTimeBelowMastery (for colour)
   */
  function buildScoreMap(byBlockNumber, setListMap) {
    const out = {};

    for (const entry of Object.values(byBlockNumber)) {
      const blockId = entry.blockID;
      if (!blockId) continue;

      const all       = entry.results || [];
      const completed = all.filter(a => a.finishStatus === 'completed');
      const recent    = completed.slice(0, LAST_N);

      const avgScore = recent.length
        ? recent.reduce((s, a) => s + scoreAttempt(a, setListMap), 0) / recent.length
        : null;

      const count  = completed.length;
      const status = count === 0 || avgScore === null ? 'none'
                   : count < MIN_ATTEMPTS             ? 'progress'
                   : avgScore >= MASTERY_THRESH        ? 'mastered'
                   :                                    'needswork';

      let bestTime             = null;
      let bestTimeBelowMastery = null;
      let bestScoreBelowMastery = null;

      for (const a of all) {
        if (a.percentComplete !== 1) continue;
        const score = scoreAttempt(a, setListMap);
        const secs  = parseFloat(a.timeSpent);
        if (isNaN(secs) || secs <= 0) continue;

        if (score >= MASTERY_THRESH) {
          if (bestTime === null || secs < bestTime) bestTime = secs;
        } else {
          if (bestTimeBelowMastery === null || secs < bestTimeBelowMastery) {
            bestTimeBelowMastery  = secs;
            bestScoreBelowMastery = score;
          }
        }
      }

      out[blockId] = { avgScore, count, status, bestTime, bestTimeBelowMastery, bestScoreBelowMastery };
    }

    return out;
  }

  // ── Colour helpers ───────────────────────────────────────────────────────────
  // Score spectrum: 0% = red → 50% = orange → (threshold−ε) = yellow → threshold+ = green

  function lerpColor([r0,g0,b0], [r1,g1,b1], t) {
    return [
      Math.round(r0 + (r1-r0)*t),
      Math.round(g0 + (g1-g0)*t),
      Math.round(b0 + (b1-b0)*t),
    ];
  }

  function scoreToRgb(score) {
    const t = MASTERY_THRESH;
    const stops = [
      [0.00,      [220, 50, 50]],
      [0.50,      [255,140, 20]],
      [t - 0.001, [245,200, 30]],
      [t,         [ 86,189, 78]],
      [1.00,      [ 86,189, 78]],
    ];
    const s = Math.max(0, Math.min(1, score));
    for (let i = 1; i < stops.length; i++) {
      const [s0, c0] = stops[i-1];
      const [s1, c1] = stops[i];
      if (s <= s1) {
        const frac = s1 === s0 ? 1 : (s - s0) / (s1 - s0);
        return lerpColor(c0, c1, frac);
      }
    }
    return stops[stops.length-1][1];
  }

  function rgbStr(score) {
    const [r,g,b] = scoreToRgb(score);
    return `rgb(${r},${g},${b})`;
  }

  // ── Time formatting ──────────────────────────────────────────────────────────

  /** Formats seconds as "45s" (< 1 min) or "1.2m" (≥ 1 min). */
  function formatTime(secs) {
    if (secs === null) return '—';
    return secs < 60 ? Math.round(secs) + 's' : (secs / 60).toFixed(1) + 'm';
  }

  // ── CSS injection ────────────────────────────────────────────────────────────

  function injectStyles() {
    if (document.getElementById('ba-ext-styles')) return;
    const el = document.createElement('style');
    el.id = 'ba-ext-styles';
    el.textContent = `
      /* ── Group header cell ("Mastery") ── */
      .ba-ext-header-group {
        text-align: center;
        padding: 4px 10px;
        white-space: nowrap;
        border-left: 1px solid #dde5ef;
      }
      .ba-ext-header-inner {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: inherit;
        font-weight: inherit;
        color: inherit;
      }

      /* ── Sub-column header cells (Status / Avg / Best Time) ── */
      .ba-ext-subheader {
        font-size: inherit;
        font-weight: inherit;
        color: inherit;
        text-align: center;
        padding: 4px 6px;
        white-space: normal;
        border-left: 1px solid #dde5ef;
        background: transparent;
      }
      /* Best Time header is wider to accommodate two-line label */
      .ba-ext-subheader.ba-ext-col-best {
        white-space: normal;
        line-height: 1.2;
        width: 90px;
        min-width: 90px;
        max-width: 90px;
        overflow: hidden;
        box-sizing: border-box;
        padding: 4px 2px;
      }

      /* ── Data cells ── */
      .ba-ext-cell {
        border-left: 1px solid #eef2f7;
        font-size: 12px;
        text-align: center;
        vertical-align: middle;
        padding: 2px 6px;
      }
      .ba-ext-cell.ba-ext-col-best {
        width: 90px;
        min-width: 90px;
        max-width: 90px;
        box-sizing: border-box;
      }
      .ba-ext-loading {
        color: #aaa;
        font-style: italic;
        font-size: 11px;
      }

      /* ── Status dot ── */
      .ba-dot {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        border-radius: 50%;
        font-size: 11px;
        font-weight: 800;
        line-height: 1;
        flex-shrink: 0;
      }
      .ba-dot-none {
        background: rgb(178,178,178);
        color: rgba(255,255,255,0.8);
      }

      /* ── Score / time text ── */
      .ba-score-val  { font-weight: 700; font-size: 12px; }
      .ba-score-none { color: rgb(178,178,178); font-size: 12px; }

      /* ── Info icon in group header ── */
      .ba-ext-info-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
        user-select: none;
        border-radius: 50%;
        line-height: 0;
      }
      .ba-ext-info-icon:hover { opacity: 0.8; }

      /* ── Help modal ── */
      .ba-modal-overlay {
        position: fixed;
        inset: 0;
        background: rgba(0,0,0,0.45);
        z-index: 99998;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .ba-modal {
        background: #fff;
        border-radius: 8px;
        max-width: 520px;
        width: 90%;
        padding: 28px 32px 24px;
        position: relative;
        z-index: 99999;
        box-shadow: 0 8px 40px rgba(0,0,0,0.18);
        font-family: inherit;
        max-height: 85vh;
        overflow-y: auto;
      }
      .ba-modal h2 {
        color: #3b6ab5;
        font-size: 20px;
        font-weight: 700;
        text-align: center;
        margin: 0 0 16px;
      }
      .ba-modal-close {
        position: absolute;
        top: 12px;
        right: 14px;
        font-size: 20px;
        color: #888;
        cursor: pointer;
        background: none;
        border: none;
        line-height: 1;
        padding: 2px 6px;
      }
      .ba-modal-close:hover { color: #333; }
      .ba-modal p  { margin: 0 0 10px; font-size: 13px; color: #374151; line-height: 1.6; }
      .ba-modal-row {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        margin: 10px 0;
        font-size: 13px;
        color: #374151;
      }
      .ba-modal-row .ba-dot { flex-shrink: 0; margin-top: 1px; }
      .ba-modal hr     { border: none; border-top: 1px solid #e5e7eb; margin: 14px 0; }
      .ba-modal strong { color: #111827; }
    `;
    (document.head || document.documentElement).appendChild(el);
  }

  // ── DOM element builders ─────────────────────────────────────────────────────

  function makeTd(className, text) {
    const td = document.createElement('td');
    td.className = className;
    if (text !== undefined) td.textContent = text;
    return td;
  }

  /**
   * Builds the coloured status dot for a lesson row.
   *
   * Colour meanings:
   *   Green  (spectrum at score) — Mastered: avg ≥ threshold, MIN_ATTEMPTS met
   *   Yellow/Orange/Red          — Needs Work: avg < threshold, MIN_ATTEMPTS met
   *   Blue dashed                — In Progress: fewer than MIN_ATTEMPTS completed
   *   Gray                       — Not Started: no completed attempts
   */
  function makeDot(avgScore, status) {
    const dot = document.createElement('span');
    dot.className = 'ba-dot';

    if (status === 'none') {
      dot.classList.add('ba-dot-none');
      dot.title = 'Not Started — no completed attempts recorded';
      return dot;
    }

    if (status === 'progress') {
      Object.assign(dot.style, {
        background: 'rgb(219,234,254)',
        color:      'rgb(59,130,246)',
        border:     '2px dashed rgb(59,130,246)',
        boxSizing:  'border-box',
        fontSize:   '13px',
      });
      dot.textContent = '…';
      const pct = avgScore !== null ? ` — ${(avgScore*100).toFixed(1)}%` : '';
      dot.title = `In Progress (< ${MIN_ATTEMPTS} attempts)${pct}`;
      return dot;
    }

    // mastered or needswork — spectrum colour
    dot.style.background = rgbStr(avgScore);
    dot.style.color      = '#fff';
    dot.textContent      = avgScore >= MASTERY_THRESH ? '✓' : '✗';
    const label = avgScore >= MASTERY_THRESH ? 'Mastered'
                : avgScore >= 0.5            ? 'Needs Work' : 'Poor Score';
    dot.title = `${label} — ${(avgScore*100).toFixed(1)}%`;
    return dot;
  }

  /** Builds the coloured percentage score text span. */
  function makeScoreSpan(avgScore, status) {
    const span = document.createElement('span');
    if (status === 'none' || avgScore === null) {
      span.className   = 'ba-score-none';
      span.textContent = '—';
      return span;
    }
    span.className   = 'ba-score-val';
    span.style.color = status === 'progress' ? 'rgb(59,130,246)' : rgbStr(avgScore);
    span.textContent = (avgScore * 100).toFixed(1) + '%';
    return span;
  }

  // ── Help modal ───────────────────────────────────────────────────────────────

  function makeInfoIcon() {
    const btn = document.createElement('span');
    btn.className = 'ba-ext-info-icon';
    btn.title     = 'About these columns';
    btn.innerHTML = `<svg viewBox="0 0 40 40" width="18" height="18" preserveAspectRatio="none" style="display:block">
      <circle cx="20" cy="20" r="20" fill="#e8453c"/>
      <path fill="#ffffff" d="M17.40483,24.98063a15.42018,15.42018,0,0,1,.13107-2.12332,7.37827,7.37827,0,0,1,.44564-1.72138,6.308,6.308,0,0,1,.82136-1.45923,9.86083,9.86083,0,0,1,1.25827-1.35439q.59418-.52427,1.101-1.02233a8.357,8.357,0,0,0,.87379-.99613,4.17985,4.17985,0,0,0,.568-1.04855,3.41327,3.41327,0,0,0,.201-1.17963,3.13711,3.13711,0,0,0-.6903-2.21943,2.66292,2.66292,0,0,0-2.03594-.734,3.42844,3.42844,0,0,0-1.05729.166,2.46753,2.46753,0,0,0-.91748.533,2.67921,2.67921,0,0,0-.64661.935,3.61617,3.61617,0,0,0-.26214,1.35439h-5.068a7.56157,7.56157,0,0,1,.64661-3.17188,6.25061,6.25061,0,0,1,1.69516-2.2107A7.088,7.088,0,0,1,16.97667,7.4261a10.84889,10.84889,0,0,1,3.102-.42816,10.97848,10.97848,0,0,1,3.28547.45437,6.75737,6.75737,0,0,1,2.44662,1.31943,5.68391,5.68391,0,0,1,1.52914,2.14954,7.58015,7.58015,0,0,1,.533,2.92721,5.85451,5.85451,0,0,1-.34952,2.07963,7.47274,7.47274,0,0,1-.9437,1.74759,12.66843,12.66843,0,0,1-1.36312,1.58156q-.76893.76022-1.62526,1.54662a6.00759,6.00759,0,0,0-.81262.90875,4.62391,4.62391,0,0,0-.52428.95243,4.47889,4.47889,0,0,0-.27961,1.066,11.25383,11.25383,0,0,0-.09612,1.24953Zm-.5068,5.3651a2.779,2.779,0,0,1,.201-1.066,2.49428,2.49428,0,0,1,.568-.84758,2.68653,2.68653,0,0,1,.89127-.568,3.37359,3.37359,0,0,1,2.34177,0,2.68653,2.68653,0,0,1,.89127.568,2.49425,2.49425,0,0,1,.568.84758,2.77883,2.77883,0,0,1,.201,1.066,2.73264,2.73264,0,0,1-.201,1.04855,2.49435,2.49435,0,0,1-.568.84758,2.5786,2.5786,0,0,1-.89127.55923,3.51137,3.51137,0,0,1-2.34177,0,2.5786,2.5786,0,0,1-.89127-.55923,2.49437,2.49437,0,0,1-.568-.84758A2.73282,2.73282,0,0,1,16.898,30.34573Z"/>
    </svg>`;
    btn.addEventListener('click', e => { e.stopPropagation(); showHelpModal(); });
    return btn;
  }

  function showHelpModal() {
    if (document.getElementById('ba-ext-modal')) return;
    const pct = Math.round(MASTERY_THRESH * 100);

    const overlay = document.createElement('div');
    overlay.className = 'ba-modal-overlay';
    overlay.id        = 'ba-ext-modal';

    const modal = document.createElement('div');
    modal.className = 'ba-modal';
    overlay.appendChild(modal);

    const close = () => overlay.remove();
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });

    modal.innerHTML = `
      <h2>Mastery Tracker</h2>
      <button class="ba-modal-close" title="Close">✕</button>
      <p>
        <strong>Added by the BA Mastery Tracker extension.</strong>
        Three columns are injected after each lesson name: a status dot,
        an average score, and a best-time value. All metrics are based on
        the last <strong>${LAST_N}</strong> completed attempts.
      </p>
      <hr>
      <p><strong>Status dot</strong></p>
    `;
    modal.querySelector('.ba-modal-close').onclick = close;

    // Status dot legend
    const dotRows = [
      { dot: makeDot(1.0,          'mastered'),  text: `<strong>Mastered</strong> — avg ≥ ${pct}% across the last ${LAST_N} completed attempts, with at least ${MIN_ATTEMPTS} attempts recorded. Dot is green.` },
      { dot: makeDot(pct/100-0.05, 'needswork'), text: `<strong>Approaching</strong> — avg close to but below the ${pct}% threshold. Dot is yellow.` },
      { dot: makeDot(0.6,          'needswork'), text: `<strong>Needs Work</strong> — avg between 50% and ${pct}%. More practice recommended. Dot is orange.` },
      { dot: makeDot(0.3,          'needswork'), text: `<strong>Poor Score</strong> — avg below 50%. Student may need targeted help. Dot is red.` },
      { dot: makeDot(0.7,          'progress'),  text: `<strong>In Progress</strong> — fewer than ${MIN_ATTEMPTS} completed attempts recorded yet. Score shown is preliminary. Dot is blue.` },
      { dot: makeDot(null,         'none'),      text: `<strong>Not Started</strong> — no completed attempts recorded. Dot is gray.` },
    ];

    for (const { dot, text } of dotRows) {
      const row = document.createElement('div');
      row.className = 'ba-modal-row';
      row.appendChild(dot);
      const p = document.createElement('p');
      p.style.margin = '0';
      p.innerHTML    = text;
      row.appendChild(p);
      modal.appendChild(row);
    }

    // Avg section
    modal.appendChild(document.createElement('hr'));
    const avgP = document.createElement('p');
    avgP.innerHTML = `<strong>Avg</strong> — Average score across the last <strong>${LAST_N}</strong> completed
      attempts, shown as a percentage. Colour matches the status dot (green ≥ ${pct}%, yellow near
      the threshold, orange mid-range, red below 50%, blue if in-progress). Shows "—" when no
      completed attempts exist.`;
    modal.appendChild(avgP);

    // Best Time section
    modal.appendChild(document.createElement('hr'));
    const bestP = document.createElement('p');
    bestP.innerHTML = `<strong>Best Time ≥ Mastery</strong> — The fastest fully-completed attempt
      (all problems answered). Colour indicates whether it met the mastery threshold:`;
    modal.appendChild(bestP);

    const timeRows = [
      { color: 'rgb(86,189,78)',  label: 'Green',  desc: `At least one attempt scored ≥ ${pct}%. Shows the fastest such attempt.` },
      { color: 'rgb(245,200,30)', label: 'Yellow', desc: `No attempt reached ${pct}%, but the best score was close (above ~${Math.round((pct/100-0.05)*100)}%). Shows the fastest attempt.` },
      { color: 'rgb(255,140,20)', label: 'Orange', desc: `Best attempt scored between 50% and ${pct}%. Shows the fastest attempt.` },
      { color: 'rgb(220,50,50)',  label: 'Red',    desc: 'Best attempt scored below 50%. Shows the fastest attempt.' },
      { color: 'rgb(178,178,178)',label: '—',      desc: 'No fully-completed attempts recorded yet.' },
    ];

    for (const { color, label, desc } of timeRows) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;margin:6px 0;font-size:13px;color:#374151;';
      const swatch = document.createElement('span');
      swatch.style.cssText = `flex-shrink:0;margin-top:2px;font-weight:700;color:${color};min-width:52px;`;
      swatch.textContent   = label;
      const desc_el = document.createElement('span');
      desc_el.textContent  = desc;
      row.appendChild(swatch);
      row.appendChild(desc_el);
      modal.appendChild(row);
    }

    modal.appendChild(document.createElement('hr'));
    const foot = document.createElement('p');
    foot.style.cssText = 'color:#6b7280;font-size:11px;';
    foot.innerHTML = `Settings adjustable in the extension popup.
      Currently: mastery threshold = <strong>${pct}%</strong>,
      last N attempts = <strong>${LAST_N}</strong>,
      min attempts required = <strong>${MIN_ATTEMPTS}</strong>.`;
    modal.appendChild(foot);

    document.body.appendChild(overlay);
  }

  // ── Table DOM helpers ────────────────────────────────────────────────────────

  /** Finds the chapter progress table on the current page. */
  function findProgressTable() {
    for (const t of document.querySelectorAll('table'))
      if (t.querySelector('a[href*="/progress/"]')) return t;
    return null;
  }

  /** Waits up to `ms` milliseconds for the progress table to appear. */
  function waitForProgressTable(ms = 15000) {
    return new Promise(resolve => {
      const existing = findProgressTable();
      if (existing) return resolve(existing);
      const timer = setTimeout(() => { obs.disconnect(); resolve(null); }, ms);
      const obs = new MutationObserver(() => {
        const t = findProgressTable();
        if (t) { clearTimeout(timer); obs.disconnect(); resolve(t); }
      });
      obs.observe(document.body, { childList: true, subtree: true });
    });
  }

  /** Returns the numeric block ID from a lesson row's link, or "test". */
  function getBlockIdFromRow(tr) {
    const a = tr.querySelector('a[href*="/progress/"]');
    if (!a) return null;
    const seg = a.getAttribute('href').split('/').pop();
    if (seg === 'test') return 'test';
    return seg ? +seg : null;
  }

  /** All rows that contain a lesson or test link. */
  function getDataRows(table) {
    return [...table.querySelectorAll('tr')].filter(tr =>
      tr.querySelector('a[href*="/progress/"]')
    );
  }

  /** The group-header row (the one with colspan cells). */
  function findGroupHeaderRow(table) {
    for (const tr of table.querySelectorAll('tr'))
      if (tr.querySelector('td[colspan], th[colspan]')) return tr;
    return null;
  }

  /** The sub-header row (column labels, immediately after the group-header row). */
  function findSubHeaderRow(table) {
    const gr = findGroupHeaderRow(table);
    if (!gr) return null;
    let next = gr.nextElementSibling;
    while (next) { if (next.tagName === 'TR') return next; next = next.nextElementSibling; }
    return [...(table.querySelector('thead')?.querySelectorAll('tr') || [])][1] || null;
  }

  // ── Header injection ─────────────────────────────────────────────────────────

  function injectHeaders(table) {
    injectGroupHeader(table);
    injectSubHeaders(table);
  }

  function injectGroupHeader(table) {
    const groupRow = findGroupHeaderRow(table);
    if (!groupRow || groupRow.querySelector('.ba-ext-header-group')) return;

    // Clone the Lessons cell to inherit BA's hashed CSS classes (fonts, colours, padding)
    const lessonsTd = [...groupRow.children].find(el =>
      (el.tagName === 'TD' || el.tagName === 'TH') &&
      !el.classList.contains('ba-ext-header-group')
    );

    let td;
    if (lessonsTd) {
      td           = lessonsTd.cloneNode(true);
      td.colSpan   = 3;
      td.className = lessonsTd.className + ' ba-ext-header-group';
      const infoDiv = td.querySelector('[class*="infoHeader"]');
      if (infoDiv) {
        for (const node of [...infoDiv.childNodes])
          if (node.nodeType === Node.TEXT_NODE) node.textContent = 'Mastery';
        const iconDiv = infoDiv.querySelector('[class*="iconModal"]');
        if (iconDiv) {
          iconDiv.style.cursor = 'pointer';
          iconDiv.addEventListener('click', e => { e.stopPropagation(); showHelpModal(); });
        }
      } else {
        td.textContent = 'Mastery';
      }
    } else {
      td           = document.createElement('td');
      td.colSpan   = 3;
      td.className = 'ba-ext-header-group';
      const inner  = document.createElement('div');
      inner.className = 'ba-ext-header-inner';
      inner.appendChild(makeInfoIcon());
      inner.appendChild(document.createTextNode('Mastery'));
      td.appendChild(inner);
    }

    const first = groupRow.firstElementChild;
    first?.nextSibling
      ? groupRow.insertBefore(td, first.nextSibling)
      : groupRow.appendChild(td);
  }

  function injectSubHeaders(table) {
    const subRow = findSubHeaderRow(table);
    if (!subRow || subRow.querySelector('.ba-ext-subheader')) return;

    const siblingTh = [...subRow.children].find(el =>
      (el.tagName === 'TH' || el.tagName === 'TD') &&
      !el.classList.contains('ba-ext-subheader')
    );

    const thStatus = makeSubHeader('Status',                  siblingTh);
    const thAvg    = makeSubHeader('Avg',                     siblingTh);
    const thBest   = makeSubHeader('Best Time<br>≥ Mastery',  siblingTh);
    thBest.classList.add('ba-ext-col-best');

    const anchor = subRow.children[2]?.nextSibling ?? null;
    if (anchor) {
      subRow.insertBefore(thStatus, anchor);
      subRow.insertBefore(thAvg,    thStatus.nextSibling);
      subRow.insertBefore(thBest,   thAvg.nextSibling);
    } else {
      subRow.append(thStatus, thAvg, thBest);
    }
  }

  /**
   * Creates a sub-header <th> by cloning a sibling BA header cell.
   * Cloning inherits BA's hashed CSS classes so our headers match the native style.
   */
  function makeSubHeader(label, siblingTh) {
    if (siblingTh) {
      const clone = siblingTh.cloneNode(true);
      clone.className = siblingTh.className + ' ba-ext-subheader';
      clone.removeAttribute('colspan');
      const titleDiv = clone.querySelector('[class*="thTitle"]')
                    || clone.querySelector('[class*="titleOuter"]')
                    || clone.querySelector('div');
      if (titleDiv) {
        (titleDiv.querySelector('div') || titleDiv).innerHTML = label;
        clone.querySelectorAll('[class*="arrow"]').forEach(el => el.remove());
      } else {
        clone.innerHTML = label;
      }
      return clone;
    }
    const th = document.createElement('th');
    th.className = 'ba-ext-subheader';
    th.innerHTML = label;
    return th;
  }

  // ── Row injection ────────────────────────────────────────────────────────────

  /** Inserts the three extension <td>s into a data row. No-op if already present. */
  function injectCellsIntoRow(tr) {
    if (tr.querySelector('.ba-ext-cell')) return;

    const cStatus = makeTd('ba-ext-cell ba-ext-loading', '…');
    const cAvg    = makeTd('ba-ext-cell ba-ext-loading', '…');
    const cBest   = makeTd('ba-ext-cell ba-ext-loading ba-ext-col-best', '…');

    const anchor = tr.children[2];
    if (anchor?.nextSibling) {
      tr.insertBefore(cStatus, anchor.nextSibling);
      tr.insertBefore(cAvg,    cStatus.nextSibling);
      tr.insertBefore(cBest,   cAvg.nextSibling);
    } else {
      tr.append(cStatus, cAvg, cBest);
    }
  }

  /** Populates the three extension cells for a row using scored data. */
  function fillRow(tr, scoreMap) {
    const blockId = getBlockIdFromRow(tr);
    const cells   = tr.querySelectorAll('.ba-ext-cell');
    if (cells.length < 3) return;

    // Test row — show dashes in our cells
    if (blockId === 'test') {
      for (const cell of cells) {
        cell.textContent = '—';
        cell.style.color = 'rgb(178,178,178)';
        cell.classList.remove('ba-ext-loading');
      }
      return;
    }

    const data   = blockId ? scoreMap[blockId] : null;
    const status = data?.status ?? 'none';

    // ── Status dot ──
    cells[0].textContent = '';
    cells[0].classList.remove('ba-ext-loading');
    cells[0].appendChild(makeDot(data?.avgScore ?? null, status));

    // ── Avg score ──
    cells[1].textContent = '';
    cells[1].classList.remove('ba-ext-loading');
    cells[1].appendChild(makeScoreSpan(data?.avgScore ?? null, status));

    // ── Best Time ──
    // Green  — has a mastery-qualifying attempt (score ≥ threshold)
    // Yellow/Orange/Red — has completed attempts but none met threshold; shows
    //                     best below-threshold time coloured by its score
    // Gray — — no fully-completed attempts at all
    cells[2].textContent = '';
    cells[2].style.color = '';
    cells[2].classList.remove('ba-ext-loading');

    if (!data || data.count === 0) {
      cells[2].textContent = '—';
      cells[2].style.color = 'rgb(178,178,178)';
    } else if (data.bestTime !== null) {
      const span = document.createElement('span');
      span.className   = 'ba-score-val';
      span.style.color = 'rgb(86,189,78)';        // green — at or above threshold
      span.textContent = formatTime(data.bestTime);
      cells[2].appendChild(span);
    } else if (data.bestTimeBelowMastery !== null) {
      const span = document.createElement('span');
      span.className   = 'ba-score-val';
      span.style.color = rgbStr(data.bestScoreBelowMastery ?? 0); // spectrum colour
      span.textContent = formatTime(data.bestTimeBelowMastery);
      cells[2].appendChild(span);
    } else {
      cells[2].textContent = '—';
      cells[2].style.color = 'rgb(178,178,178)';
    }
  }

  /** Marks all extension cells with a red "!" and an error tooltip. */
  function showCellError(table, message) {
    for (const cell of table.querySelectorAll('.ba-ext-cell')) {
      cell.textContent = '!';
      cell.title       = message;
      cell.classList.remove('ba-ext-loading');
      cell.style.color = '#dc2626';
    }
  }

  // ── Progress summary bar ─────────────────────────────────────────────────────

  /**
   * Injects a summary <div> directly after the table (outside the tbody so
   * the MutationObserver watching tbody never triggers on it).
   *
   * Shows: "X of Y lessons mastered (Z%)" label + segmented progress bar,
   * one segment per lesson, coloured by status.
   */
  function injectSummary(table, scoreMap) {
    document.getElementById('ba-ext-summary')?.remove();

    const rows = getDataRows(table).filter(tr => {
      const id = getBlockIdFromRow(tr);
      return id && id !== 'test';
    });
    if (!rows.length) return;

    const segments = rows.map(tr => {
      const data = scoreMap?.[getBlockIdFromRow(tr)];
      return { status: data?.status ?? 'none', avg: data?.avgScore ?? null };
    });

    const total    = segments.length;
    const mastered = segments.filter(s => s.status === 'mastered').length;
    const pct      = Math.round((mastered / total) * 100);

    const segColor = s => {
      if (s.status === 'none')     return 'rgb(209,213,219)';
      if (s.status === 'progress') return 'rgb(147,197,253)';
      if (s.status === 'mastered') return 'rgb(86,189,78)';
      if (s.avg !== null)          return rgbStr(s.avg);
      return 'rgb(209,213,219)';
    };

    const labelColor = mastered === total    ? 'rgb(86,189,78)'
                     : mastered/total >= 0.5 ? 'rgb(59,130,246)'
                     :                         'rgb(107,114,128)';

    const wrapper = document.createElement('div');
    wrapper.id = 'ba-ext-summary';
    wrapper.style.cssText = [
      'box-sizing:border-box',
      'padding:10px 16px 12px',
      'background:rgb(242,242,242)',
      'border-top:1px solid #e5e7eb',
      'font-family:inherit',
    ].join(';');

    const label = document.createElement('div');
    label.style.cssText = `text-align:center;font-weight:600;font-size:13px;margin-bottom:7px;color:${labelColor};`;
    label.textContent   = `${mastered} of ${total} lessons mastered (${pct}%)`;
    wrapper.appendChild(label);

    const track = document.createElement('div');
    track.style.cssText = 'height:12px;border-radius:6px;overflow:hidden;background:#e5e7eb;display:flex;';

    const segW = (100 / total).toFixed(4);
    segments.forEach((seg, i) => {
      const bar = document.createElement('div');
      bar.style.cssText = [
        'height:100%',
        'flex-shrink:0',
        `width:${segW}%`,
        `background:${segColor(seg)}`,
        i > 0 ? 'border-left:1px solid rgba(255,255,255,0.4)' : '',
      ].filter(Boolean).join(';');
      bar.title = seg.status === 'mastered'  ? 'Mastered'
                : seg.status === 'needswork' ? `Needs Work (${seg.avg !== null ? Math.round(seg.avg*100)+'%' : '—'})`
                : seg.status === 'progress'  ? 'In Progress'
                : 'Not Started';
      track.appendChild(bar);
    });

    wrapper.appendChild(track);
    table.after(wrapper);
  }

  // ── DOM cleanup ──────────────────────────────────────────────────────────────

  /** Removes all injected elements. Called when navigating away from a chapter page. */
  function cleanupInjection() {
    document.querySelectorAll(
      '.ba-ext-cell, .ba-ext-subheader, .ba-ext-header-group, #ba-ext-summary, #ba-ext-modal'
    ).forEach(el => el.remove());
    document.querySelectorAll(`[${INJECTED_ATTR}]`).forEach(el =>
      el.removeAttribute(INJECTED_ATTR)
    );
  }

  // ── Orchestration ────────────────────────────────────────────────────────────

  let sortObserver = null;
  let sortDebounce = null; // module-scoped so checkUrl() can cancel it
  let running      = false;

  async function run() {
    if (running) return;
    running = true;
    try   { await _run(); }
    catch (err) { ERR('Unexpected error:', err); }
    finally { running = false; }
  }

  async function _run() {
    injectStyles();

    const parsed = parseProgressUrl(location.href);
    if (!parsed) return;

    const chapterId = resolveChapterId(parsed);
    if (!chapterId) { ERR('Could not resolve chapter ID', parsed); return; }

    const table = await waitForProgressTable();
    if (!table) { ERR('Progress table not found within timeout'); return; }

    // Tear down any previous injection before re-running
    sortObserver?.disconnect();
    sortObserver = null;
    table.removeAttribute(INJECTED_ATTR);
    table.querySelectorAll('.ba-ext-cell, .ba-ext-subheader, .ba-ext-header-group')
         .forEach(el => el.remove());
    document.getElementById('ba-ext-summary')?.remove();
    document.getElementById('ba-ext-modal')?.remove();
    table.setAttribute(INJECTED_ATTR, '1');

    await loadSettings();
    injectHeaders(table);

    // Show loading placeholders while data fetches
    for (const tr of getDataRows(table)) injectCellsIntoRow(tr);

    let scoreMap;
    try {
      const fiberData = await fetchFromFiber(parsed.studentId);
      const { byBlockNumber, setListMap } =
        fiberData ?? await fetchFromApi(chapterId, parsed.studentId);

      scoreMap = buildScoreMap(byBlockNumber, setListMap);
      for (const tr of getDataRows(table)) fillRow(tr, scoreMap);
      LOG(`✓ ${Object.keys(scoreMap).length} lessons scored`);
      injectSummary(table, scoreMap);
    } catch (err) {
      ERR('Failed to load data:', err);
      showCellError(table, err.message);
      return;
    }

    // Re-fill rows after BA re-renders them on sort-column click
    const tbody = table.querySelector('tbody') || table;
    sortDebounce = null;
    sortObserver = new MutationObserver(() => {
      clearTimeout(sortDebounce);
      sortDebounce = setTimeout(() => {
        if (!isChapterProgressUrl(location.href)) return; // belt-and-suspenders URL guard
        for (const tr of getDataRows(table)) {
          injectCellsIntoRow(tr);
          fillRow(tr, scoreMap);
        }
        injectSummary(table, scoreMap);
      }, 30);
    });
    sortObserver.observe(tbody, { childList: true, subtree: true });
  }

  // ── SPA navigation ───────────────────────────────────────────────────────────
  // BA uses pushState routing. We intercept history methods and poll as a
  // fallback to catch all navigations.

  let lastUrl = '';

  function checkUrl() {
    const url = location.href;
    if (url === lastUrl) return;
    lastUrl = url;

    // Cancel pending debounce BEFORE disconnecting the observer. Without this,
    // a queued 30ms callback can fire after navigation and inject columns into
    // non-chapter pages (lesson-detail or level-overview pages).
    clearTimeout(sortDebounce);
    sortDebounce = null;
    sortObserver?.disconnect();
    sortObserver = null;

    if (isChapterProgressUrl(url)) {
      run();
    } else {
      cleanupInjection();
    }
  }

  setInterval(checkUrl, 400);

  const _push    = history.pushState.bind(history);
  const _replace = history.replaceState.bind(history);
  history.pushState    = (...a) => { _push(...a);    setTimeout(checkUrl, 100); };
  history.replaceState = (...a) => { _replace(...a); setTimeout(checkUrl, 100); };
  window.addEventListener('popstate', () => setTimeout(checkUrl, 100));

  // Re-run when user saves new settings in the popup
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'BA_REINJECT' && isChapterProgressUrl(location.href)) run();
  });

  if (document.body) checkUrl();
  else document.addEventListener('DOMContentLoaded', checkUrl);

})();
