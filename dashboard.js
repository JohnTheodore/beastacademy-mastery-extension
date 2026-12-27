const get = id => document.getElementById(id);
const { chapters, settings } = BAConfig;
const { percent, duration, scoreChapter } = BAMasteryScoring;
const level = get('level-select');
const chapter = get('chapter-select');
const form = get('report');
let defaults;
let request;

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function populateChapters() {
  const options = chapters[level.value] ?? [];
  chapter.replaceChildren(new Option('Pick a chapter', ''));
  options.forEach(([id, name], index) => chapter.add(new Option(`${index + 1}. ${name}`, id)));
  chapter.disabled = options.length === 0;
}

async function initialize() {
  const [synced, local, tabs] = await Promise.all([
    BAConfig.loadSettings(),
    chrome.storage.local.get(['studentId', 'level', 'chapterId', 'threshold', 'lastN']),
    chrome.tabs.query({ url: 'https://beastacademy.com/*' }),
  ]);
  defaults = synced;
  const detected = tabs.map(tab => BAConfig.studentIdFromUrl(tab.url)).find(Boolean);
  get('student-id').value = local.studentId ?? detected ?? '';
  const saved = settings({
    ...synced, masteryPct: local.threshold ?? synced.masteryPct, lastN: local.lastN ?? synced.lastN,
  });
  get('threshold').value = saved.masteryPct;
  get('last-n').value = saved.lastN;
  level.add(new Option('Pick a level', ''));
  for (const key of Object.keys(chapters)) level.add(new Option('Level ' + key.slice(1), key));
  level.value = local.level ?? '';
  populateChapters();
  chapter.value = local.chapterId ?? '';
  get('run-btn').disabled = false;
}

function reset() {
  request?.abort();
  request = null;
  get('run-btn').disabled = false;
  for (const id of ['summary', 'results-wrap', 'chapter-heading', 'empty']) get(id).style.display = 'none';
  get('table-body').replaceChildren();
  get('status-bar').replaceChildren();
}

const pills = {
  mastered: ['green', '✓ Mastered'], needswork: ['red', '✗ Needs Work'],
  unavailable: ['amber', 'Score unavailable'], progress: ['amber', 'In Progress'],
  none: ['amber', 'Not started'],
};

function lessonRow(lesson, threshold) {
  const row = document.createElement('tr');
  const [color, label] = pills[lesson.status];
  const status = row.insertCell();
  status.append(element('span', 'pill pill-' + color, label));
  row.append(element('td', 'col-lesson', lesson.name));

  const dots = element('div', 'dots-cell');
  for (const score of lesson.recent.slice(0, 8).reverse()) {
    const shade = score === null ? 'grey' : score >= threshold ? 'green' : 'red';
    const dot = element('span', 'dot dot-' + shade);
    dot.title = percent(score);
    dots.append(dot);
  }
  if (!dots.childElementCount) dots.append(element('span', 'dot dot-grey'));
  row.insertCell().append(dots);

  const score = lesson.avgScore;
  const wrap = element('div', 'score-cell');
  if (score !== null) {
    const color = score >= threshold ? 'var(--green)' : score >= 0.7 ? 'var(--amber)' : 'var(--red)';
    const track = element('div', 'score-bar-track');
    const fill = element('div', 'score-bar-fill');
    fill.style.background = color;
    fill.style.width = score * 100 + '%';
    track.append(fill);
    wrap.style.color = color;
    wrap.append(track);
  }
  wrap.append(element('span', 'score-num', percent(score)));
  row.insertCell().append(wrap);
  row.append(
    element('td', 'col-att', lesson.count || '—'),
    element('td', 'col-fastest', duration(lesson.fastest)),
    element('td', 'col-total', lesson.points || '—'),
    element('td', 'col-date', lesson.lastTime ?? '—'),
  );
  return row;
}

function render(lessons, options) {
  if (!lessons.length) {
    get('empty').style.display = 'block';
    return;
  }
  const mastered = lessons.filter(l => l.status === 'mastered').length;
  const pct = Math.round(mastered * 100 / lessons.length) + '%';
  get('sum-mastered').textContent = mastered;
  get('sum-total').textContent = lessons.length;
  get('sum-pct').textContent = pct;
  get('sum-bar').style.width = pct;
  get('sum-thresh').textContent = `Mastery ≥ ${options.masteryPct}%`;
  get('sum-lastn-note').textContent = `Avg of last ${options.lastN} attempts`;
  get('summary').style.display = 'flex';
  get('chapter-badge').textContent = level.value;
  get('chapter-title').textContent = 'Chapter ' + chapter.selectedOptions[0].text;
  get('chapter-meta').textContent = `${lessons.length} lesson${lessons.length === 1 ? '' : 's'}`;
  get('chapter-heading').style.display = 'flex';
  get('table-body').replaceChildren(...lessons.map(l => lessonRow(l, options.masteryPct / 100)));
  get('results-wrap').style.display = 'block';
}

async function runReport(event) {
  event.preventDefault();
  reset();
  const studentId = Number(get('student-id').value);
  const chapterId = Number(chapter.value);
  if (!Number.isSafeInteger(studentId) || studentId <= 0 || !chapterId) {
    get('status-bar').textContent = 'Enter a student ID and select a chapter.';
    return;
  }
  const options = settings({
    ...defaults, masteryPct: get('threshold').valueAsNumber, lastN: get('last-n').valueAsNumber,
  });
  const controller = new AbortController();
  request = controller;
  get('run-btn').disabled = true;
  const status = get('status-bar');
  status.append(element('div', 'spinner'), 'Loading report…');
  try {
    await chrome.storage.local.set({
      studentId, level: level.value, chapterId, threshold: options.masteryPct, lastN: options.lastN,
    });
    const report = await BAReports.fetchChapter({ studentId, chapterId }, controller.signal);
    if (controller.signal.aborted) return;
    status.replaceChildren();
    render([...scoreChapter(report, options).values()], options);
  } catch (error) {
    if (!controller.signal.aborted) status.replaceChildren(element('span', 'error-text', error.message));
  } finally {
    if (request === controller) get('run-btn').disabled = false;
  }
}

level.addEventListener('change', populateChapters);
form.addEventListener('input', reset);
form.addEventListener('submit', runReport);
initialize().catch(() => { get('status-bar').textContent = 'Unable to load report settings.'; });
