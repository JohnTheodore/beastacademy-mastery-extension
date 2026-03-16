// ba-core.js
// All API calls and scoring logic ported from beastacademy_get_report.py

const API_BLOCKS_URL  = "https://beastacademy.com/api/report/getBlocks";
const API_RESULTS_URL = "https://beastacademy.com/api/report/getBlockResults";

// ── Chapter metadata (sourced from ba_constants.py) ──────────────────────────

const ALL_CHAPTER_IDS = {
  // Level 1
  "78": "Counting",
  "79": "Shapes",
  "80": "Comparing",
  "81": "Addition",
  "82": "Subtraction",
  "83": "Categories",
  "84": "Addition & Subtraction",
  "85": "Comparing",
  "86": "Patterns",
  "87": "Big Numbers",
  "88": "Measurement",
  "89": "Problem Solving",
  // Level 2
  "64": "Place Value",
  "65": "Comparing",
  "66": "Addition",
  "67": "Subtraction",
  "68": "Expressions",
  "69": "Problem Solving",
  "70": "Measurement",
  "71": "Strategies (+ & -)",
  "72": "Odds & Evens",
  "73": "Big Numbers",
  "74": "Algorithms (+ & -)",
  "75": "Problem Solving",
  // Level 3
  "1":  "Shapes",
  "2":  "Skip-Counting",
  "3":  "Perimeter & Area",
  "4":  "Multiplication",
  "5":  "Perfect Squares",
  "6":  "The Distributive Property",
  "7":  "Variables",
  "8":  "Division",
  "9":  "Measurement",
  "10": "Fractions",
  "11": "Estimation",
  "12": "Area",
  // Level 4
  "14": "Shapes",
  "15": "Multiplication",
  "16": "Exponents",
  "17": "Counting",
  "18": "Division",
  "19": "Logic",
  "20": "Factors",
  "21": "Fractions (+ & -)",
  "22": "Integers",
  "23": "Fractions (\u00d7 & \u00f7)",
  "24": "Decimals",
  "25": "Probability",
  // Level 5
  "52": "3D Solids",
  "53": "Integers",
  "54": "Expressions & Equations",
  "55": "Statistics",
  "56": "Factors & Multiples",
  "57": "Fractions",
  "58": "Sequences",
  "59": "Ratios & Rates",
  "60": "Decimals",
  "61": "Percents",
  "62": "Square Roots",
  "63": "Exponents",
};

const BA_LEVEL_CHAPTERS_MAP = {
  "L1": ["78","79","80","81","82","83","84","85","86","87","88","89"],
  "L2": ["64","65","66","67","68","69","70","71","72","73","74","75"],
  "L3": ["1","2","3","4","5","6","7","8","9","10","11","12"],
  "L4": ["14","15","16","17","18","19","20","21","22","23","24","25"],
  "L5": ["52","53","54","55","56","57","58","59","60","61","62","63"],
};

// ── API helpers ───────────────────────────────────────────────────────────────

async function apiFetch(url, body) {
  const resp = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} from ${url}`);
  return resp.json();
}

export async function fetchLevelInfo(chapterIds) {
  return apiFetch(API_BLOCKS_URL, { chapterIDs: chapterIds });
}

export async function fetchChapterReport(chapterId, studentId) {
  return apiFetch(API_RESULTS_URL, {
    chapterID: chapterId,
    studentIDs: [studentId],
  });
}

// ── Data mapping ──────────────────────────────────────────────────────────────

export function mapLessonToChapter(levelInfo) {
  const lessonMap = {};
  for (const [chapId, chapData] of Object.entries(levelInfo.chapters)) {
    const chapterName = ALL_CHAPTER_IDS[chapId] ?? `Chapter ${chapId}`;
    for (const block of chapData.blocks) {
      lessonMap[block.id] = { ...block, chapter_name: chapterName };
    }
  }
  return lessonMap;
}

// ── Scoring ───────────────────────────────────────────────────────────────────

function computeSimpleCorrectRate(questions) {
  if (!questions || questions.length === 0) return 0;
  const correct = questions.filter(
    (q) => q.outcome === "correct" && (q.trials ?? []).length === 1
  ).length;
  return correct / questions.length;
}

function computeFillDrillScore(attempt, percentCorrect) {
  const stars = attempt.stars ?? 0;
  return ({ 3: percentCorrect, 2: 0.8, 1: 0.7 })[stars] ?? 0.6;
}

function computeRoteCorrectRate(attempt, lessonMap) {
  const objId      = attempt.objectID;
  const resultType = lessonMap[objId]?.setList?.resultType;
  const problems   = attempt.progress?.problems?.[0];
  if (!problems) return 0;
  const numCorrect = problems.customState?.numCorrect ?? 0;
  const total      = problems.trials?.length ?? 0;
  const baseRate   = total > 0 ? numCorrect / total : 0;
  if (resultType === "fillDrill") return computeFillDrillScore(attempt, baseRate);
  return baseRate;
}

function averageRecentAttemptsScore(attempts, lessonMap, lastN = 3) {
  const scores = [];
  for (const att of attempts.slice(0, lastN)) {
    if (att.setNumber === "G") {
      scores.push(computeRoteCorrectRate(att, lessonMap));
    } else {
      const questions = att.progress?.problems ?? [];
      scores.push(computeSimpleCorrectRate(questions));
    }
  }
  if (scores.length === 0) return 0;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 1000) / 1000;
}

function filterCompleted(attempts) {
  return attempts.filter((a) => a.finishStatus === "completed");
}

function getLastFinishedTime(attempts) {
  if (!attempts || attempts.length === 0) return null;
  const ts = attempts[0].finishedAt;
  return ts ? ts.slice(0, -8) : null;
}

function getFastestTimeMinute(lessonKey, chapterReport) {
  let fastest = null;
  for (const res of chapterReport[lessonKey]?.results ?? []) {
    if (res.percentComplete !== 1) continue;
    const mins = Math.round(parseFloat(res.timeSpent ?? 0) / 60);
    if (fastest === null || mins < fastest) fastest = mins;
  }
  return fastest;
}

// ── Main analysis ─────────────────────────────────────────────────────────────

export function analyzeChapter(chapterResults, chapterId, lessonMap, options = {}) {
  const { minAttempts = 3, masteryThresh = 0.832, lastN = 3 } = options;

  const levelName = Object.entries(BA_LEVEL_CHAPTERS_MAP).find(([, chs]) =>
    chs.includes(String(chapterId))
  )?.[0] ?? "??";

  const lessons = [];

  for (const [lessonKey, report] of Object.entries(chapterResults)) {
    if (lessonKey === "test") continue;
    const lessonId = report.blockID;
    const info     = lessonMap[lessonId];
    if (!info) continue;

    const completed = filterCompleted(report.results ?? []);
    const lastTime  = getLastFinishedTime(completed);
    const avgScore  = averageRecentAttemptsScore(completed, lessonMap, lastN);
    const fastest   = getFastestTimeMinute(lessonKey, chapterResults);
    const mastered  = avgScore >= masteryThresh && completed.length >= minAttempts;

    // Annotate each recent attempt with its individual score for dot rendering
    const recentAttempts = completed.slice(0, lastN).map((att) => {
      let score = 0;
      if (att.setNumber === "G") {
        score = computeRoteCorrectRate(att, lessonMap);
      } else {
        score = computeSimpleCorrectRate(att.progress?.problems ?? []);
      }
      return { ...att, _score: score };
    });

    // Total XP/points earned across all attempts
    const totalPoints = (report.results ?? []).reduce((sum, r) => {
      return sum + (r.pointsEarned ?? r.xpEarned ?? 0);
    }, 0);

    lessons.push({
      lessonId,
      levelName,
      chapterName:    info.chapter_name,
      displayName:    info.displayName,
      lastTime,
      avgScore,
      fastest,
      mastered,
      attemptCount:   completed.length,
      recentAttempts,
      totalPoints:    totalPoints > 0 ? totalPoints : null,
    });
  }

  return lessons;
}

// ── Student ID detection ──────────────────────────────────────────────────────

export async function detectStudentIdFromTabs() {
  return new Promise((resolve) => {
    chrome.tabs.query({ url: "https://beastacademy.com/*" }, (tabs) => {
      for (const tab of tabs) {
        const m = tab.url?.match(/\/parent\/students\/(\d+)\//);
        if (m) { resolve(parseInt(m[1], 10)); return; }
      }
      resolve(null);
    });
  });
}

export { ALL_CHAPTER_IDS, BA_LEVEL_CHAPTERS_MAP };
