import {
  fetchLevelInfo,
  fetchChapterReport,
  mapLessonToChapter,
  analyzeChapter,
  detectStudentIdFromTabs,
  ALL_CHAPTER_IDS,
  BA_LEVEL_CHAPTERS_MAP,
} from "./ba-core.js";

// ── DOM helpers ───────────────────────────────────────────────────────────────
const $  = (id) => document.getElementById(id);
const el = (tag, cls, txt) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
};

// ── Populate chapter dropdown when level changes ──────────────────────────────
function populateChapters(level) {
  const sel = $("chapter-select");
  sel.innerHTML = "";
  if (!level) {
    sel.appendChild(new Option("— pick level first —", ""));
    sel.disabled = true;
    return;
  }
  sel.appendChild(new Option("— pick chapter —", ""));
  for (const chapId of BA_LEVEL_CHAPTERS_MAP[level] ?? []) {
    const name = ALL_CHAPTER_IDS[chapId] ?? `Chapter ${chapId}`;
    sel.appendChild(new Option(name, chapId));
  }
  sel.disabled = false;
}

$("level-select").addEventListener("change", (e) => {
  populateChapters(e.target.value);
  resetResults();
});

// ── Restore persisted settings ────────────────────────────────────────────────
chrome.storage.local.get(["studentId", "level", "chapterId", "threshold", "lastN"], (prefs) => {
  if (prefs.studentId) $("student-id").value = prefs.studentId;
  if (prefs.threshold) $("threshold").value  = prefs.threshold;
  if (prefs.lastN)     $("last-n").value     = prefs.lastN;
  if (prefs.level) {
    $("level-select").value = prefs.level;
    populateChapters(prefs.level);
    if (prefs.chapterId) $("chapter-select").value = prefs.chapterId;
  }
});

// Auto-detect student ID from any open BA tab
detectStudentIdFromTabs().then((sid) => {
  if (sid && !$("student-id").value) $("student-id").value = String(sid);
});

// ── Wire up button ────────────────────────────────────────────────────────────
$("run-btn").addEventListener("click", runReport);

// ── UI state helpers ──────────────────────────────────────────────────────────
function resetResults() {
  $("summary").style.display         = "none";
  $("results-wrap").style.display    = "none";
  $("chapter-heading").style.display = "none";
  $("empty").style.display           = "none";
  $("status-bar").innerHTML          = "";
  $("table-body").innerHTML          = "";
}

function setStatus(msg, loading = false, isError = false) {
  const bar = $("status-bar");
  bar.innerHTML = "";
  if (loading) bar.appendChild(el("div", "spinner"));
  bar.appendChild(el("span", isError ? "error-text" : null, msg));
}

function clearStatus() { $("status-bar").innerHTML = ""; }

// ── Dot indicators (like BA's colored circle history) ────────────────────────
// attempts: array of completed attempt objects, lastN: how many to show
function buildDots(attempts, lastN) {
  const wrap = el("div", "dots-cell");
  const show = attempts.slice(0, Math.min(lastN + 2, 8)); // show a few extra for context
  if (show.length === 0) {
    const d = el("div", "dot dot-grey");
    wrap.appendChild(d);
    return wrap;
  }
  // reverse so oldest → newest left to right
  for (const att of [...show].reverse()) {
    let cls = "dot dot-grey";
    const score = att._score ?? 0;
    if (score >= 0.832) cls = "dot dot-green";
    else if (score > 0)  cls = "dot dot-red";
    wrap.appendChild(el("div", cls));
  }
  return wrap;
}

// ── Score bar ─────────────────────────────────────────────────────────────────
function scoreBar(pct, masteryPct) {
  const color = pct >= masteryPct
    ? "var(--green)" : pct >= 70
    ? "var(--amber)" : "var(--red)";
  const track = el("div", "score-bar-track");
  const fill  = el("div", "score-bar-fill");
  fill.style.width      = `${Math.min(pct, 100)}%`;
  fill.style.background = color;
  track.appendChild(fill);
  return track;
}

// ── Main report runner ────────────────────────────────────────────────────────
async function runReport() {
  const btn = $("run-btn");

  const studentField = $("student-id");
  const studentRaw   = (studentField.value || studentField.placeholder || "").trim();
  const chapterId    = parseInt($("chapter-select").value, 10);
  const level        = $("level-select").value;
  const threshRaw    = parseFloat($("threshold").value);
  const lastN        = Math.max(1, parseInt($("last-n").value, 10) || 3);

  if (!studentRaw) { setStatus("Please enter your Student ID.", false, true); return; }
  if (!level)      { setStatus("Please select a level.", false, true); return; }
  if (!chapterId)  { setStatus("Please select a chapter.", false, true); return; }

  studentField.value = studentRaw;
  const studentId     = parseInt(studentRaw, 10);
  const masteryThresh = isNaN(threshRaw) ? 0.832 : threshRaw / 100;
  const masteryPct    = masteryThresh * 100;

  chrome.storage.local.set({
    studentId: studentRaw,
    level,
    chapterId: String(chapterId),
    threshold: $("threshold").value,
    lastN: String(lastN),
  });

  btn.disabled = true;
  resetResults();

  try {
    setStatus("Fetching chapter report…", true);
    const rep      = await fetchChapterReport(chapterId, studentId);
    const studStr  = String(studentId);
    const studData = rep?.students?.[studStr];

    if (!studData) throw new Error(
      `No data found for student ${studentId}. Make sure you're logged into beastacademy.com.`
    );

    const chapterResults = studData.byBlockNumber;
    if (!chapterResults || Object.keys(chapterResults).length === 0)
      throw new Error("Chapter hasn't been started yet.");

    const actualChapterId = studData.chapterTotals?.chapterID ?? chapterId;

    setStatus("Fetching lesson metadata…", true);
    const lvlInfo   = await fetchLevelInfo([actualChapterId]);
    const lessonMap = mapLessonToChapter(lvlInfo);

    setStatus("Analyzing scores…", true);
    const lessons = analyzeChapter(chapterResults, actualChapterId, lessonMap, {
      minAttempts: 3,
      masteryThresh,
      lastN,
    });

    if (lessons.length === 0) {
      $("empty").style.display = "block";
      clearStatus();
      return;
    }

    // ── Summary ───────────────────────────────────────────────────────────────
    const mastered = lessons.filter((l) => l.mastered).length;
    const total    = lessons.length;
    const pct      = total > 0 ? Math.round((mastered / total) * 100) : 0;

    $("sum-mastered").textContent  = mastered;
    $("sum-total").textContent     = total;
    $("sum-pct").textContent       = `${pct}%`;
    $("sum-bar").style.width       = `${pct}%`;
    $("sum-thresh").textContent    = `Mastery ≥ ${masteryPct.toFixed(1)}%`;
    $("sum-lastn-note").textContent = `Avg of last ${lastN} attempts`;
    $("summary").style.display     = "flex";

    // ── Chapter heading ───────────────────────────────────────────────────────
    const chapName = ALL_CHAPTER_IDS[String(chapterId)] ?? `Chapter ${chapterId}`;
    $("chapter-badge").textContent  = level;
    $("chapter-title").textContent  = `Chapter ${chapterId < 10 ? "0" : ""}${chapterId}: ${chapName}`;
    $("chapter-meta").textContent   = `${lessons.length} lessons · ID ${chapterId}`;
    $("chapter-heading").style.display = "flex";

    // ── Table rows ────────────────────────────────────────────────────────────
    const tbody = $("table-body");
    lessons.forEach((lesson, idx) => {
      const tr = el("tr");
      tr.style.animationDelay = `${idx * 25}ms`;

      // Status pill
      const tdStatus = el("td");
      let pillClass, pillLabel;
      if (lesson.mastered) {
        pillClass = "pill-green"; pillLabel = "\u2713 Mastered";
      } else if (lesson.attemptCount >= 3) {
        pillClass = "pill-red";   pillLabel = "\u2717 Needs Work";
      } else {
        pillClass = "pill-amber"; pillLabel = "In Progress";
      }
      tdStatus.appendChild(el("span", `pill ${pillClass}`, pillLabel));
      tr.appendChild(tdStatus);

      // Lesson name
      tr.appendChild(el("td", "col-lesson", lesson.displayName));

      // Dot indicators
      const tdDots = el("td");
      tdDots.appendChild(buildDots(lesson.recentAttempts ?? [], lastN));
      tr.appendChild(tdDots);

      // Score bar + number
      const pctVal    = Math.round(lesson.avgScore * 1000) / 10;
      const tdScore   = el("td");
      const scoreWrap = el("div", "score-cell");
      scoreWrap.appendChild(scoreBar(pctVal, masteryPct));
      const scoreNum = el("span", "score-num");
      scoreNum.textContent = lesson.attemptCount === 0 ? "\u2014" : `${pctVal.toFixed(1)}%`;
      scoreNum.style.color = pctVal >= masteryPct
        ? "var(--green)" : pctVal >= 70 ? "var(--amber)" : "var(--red)";
      scoreWrap.appendChild(scoreNum);
      tdScore.appendChild(scoreWrap);
      tr.appendChild(tdScore);

      // Attempts
      tr.appendChild(el("td", "col-att",
        lesson.attemptCount > 0 ? String(lesson.attemptCount) : "\u2014"));

      // Fastest
      tr.appendChild(el("td", "col-fastest",
        lesson.fastest !== null ? `${lesson.fastest}m` : "\u2014"));

      // Total points (sum of all scores across attempts shown as a raw number)
      tr.appendChild(el("td", "col-total",
        lesson.totalPoints != null ? String(lesson.totalPoints) : "\u2014"));

      // Last date
      tr.appendChild(el("td", "col-date",
        lesson.lastTime ? lesson.lastTime.replace("T", " ").slice(0, 10) : "\u2014"));

      tbody.appendChild(tr);
    });

    $("results-wrap").style.display = "block";
    clearStatus();

  } catch (err) {
    setStatus(err.message ?? "Unknown error occurred.", false, true);
    $("empty").style.display = "block";
  } finally {
    btn.disabled = false;
  }
}
