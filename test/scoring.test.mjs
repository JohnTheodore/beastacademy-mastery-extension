import test from 'node:test';
import assert from 'node:assert/strict';
import '../shared/config.js';
import '../shared/scoring.js';

function game(customState, extra = {}) {
  return {
    setNumber: 'G', finishStatus: 'completed',
    progress: { problems: [{ customState, trials: [] }] },
    ...extra,
  };
}

function bubbles(captured, missed, wrong, extra) {
  return game({
    squaresCaptured: Array(captured).fill(4),
    squaresMissed: Array(missed).fill(9),
    nonSquaresCaptured: Array(wrong).fill(3),
  }, extra);
}

function lesson(results, resultType, options) {
  return BAMasteryScoring.scoreLesson(results, { setList: { resultType } }, options);
}

test('Perfect Square Bubbles uses correct captures, misses and incorrect pops', () => {
  const results = [
    bubbles(1, 0, 0, { finishStatus: 'inProgress' }),
    bubbles(1, 0, 0), bubbles(3, 1, 1), bubbles(4, 1, 0), bubbles(1, 0, 0),
  ];
  const row = lesson(results, 'bubbleGame');
  assert.deepEqual(row.recent, [1, 0.6, 0.8]);
  assert.equal((row.avgScore * 100).toFixed(1), '80.0');
  assert.equal(row.count, 4);
  assert.equal(row.status, 'needswork');
});

test('bubble counters also work without game metadata or a G set number', () => {
  const result = bubbles(1, 0, 0, { setNumber: 1 });
  assert.equal(lesson([result, result, result]).status, 'mastered');
});

test('empty or missing results cannot create a zero or count toward mastery', () => {
  const missing = [bubbles(0, 0, 0), game({ squaresCaptured: [4] }), game({})];
  assert.equal(lesson(missing, 'bubbleGame').avgScore, null);
  const mixed = lesson([bubbles(1, 0, 0), ...missing, bubbles(0, 1, 0)], 'bubbleGame');
  assert.equal(mixed.avgScore, 1);
  assert.equal(mixed.scoredCount, 2);
  assert.equal(mixed.status, 'progress');
  assert.equal(lesson([bubbles(0, 1, 0)], 'bubbleGame').avgScore, 0);
});

test('games with no trials use the relevant report denominator', () => {
  for (const [type, counters] of [
    ['arithmeticDrill', { submissions: 4 }],
    ['ropeClimbDrill', { submissions: 4 }],
    ['flashcardDrill', { totalProblems: 4 }],
    ['snowballGame', { numProblemsStart: 10, numProblemsRemaining: 6 }],
    ['fillDrill', { numReactions: 4, totalProblems: 100 }],
  ]) {
    const attempt = game({ numCorrect: 3, ...counters }, { stars: 3 });
    assert.equal(lesson([attempt], type).avgScore, 0.75, type);
  }
});

test('trial-based scoring, fill drill star adjustments and first tries are preserved', () => {
  const drill = game({ numCorrect: 1 });
  drill.progress.problems[0].trials = [{}, {}];
  assert.equal(lesson([drill], 'multiplicationChart').avgScore, 0.5);
  for (const [stars, expected] of [[0, 0.6], [1, 0.7], [2, 0.8], [3, 0.5]]) {
    assert.equal(lesson([{ ...drill, stars }], 'fillDrill').avgScore, expected);
  }
  const problems = [
    { outcome: 'correct', trials: [{}] },
    { outcome: 'correct', trials: [{}, {}] },
    { outcome: 'incorrect', trials: [{}] },
  ];
  const standard = { finishStatus: 'completed', setNumber: 1, progress: { problems } };
  assert.equal(lesson([standard], 'standard').avgScore, 1 / 3);
});

test('best time prioritizes mastery, excludes unscored times and looks beyond recent attempts', () => {
  const timed = timeSpent => ({ percentComplete: 1, timeSpent });
  const results = [
    game({}, timed(10)), bubbles(1, 1, 0, timed(30)), bubbles(3, 1, 0, timed(60)),
    bubbles(1, 0, 0, timed(120)), bubbles(1, 0, 0, timed(90)), bubbles(1, 0, 0, timed(0)),
  ];
  const row = lesson(results, 'bubbleGame');
  assert.equal(row.avgScore, 0.625);
  assert.equal(row.fastest, 10);
  assert.deepEqual(row.best, { seconds: 90, score: 1, qualifies: true });
  assert.deepEqual(lesson(results.slice(0, 3)).best, { seconds: 30, score: 0.5, qualifies: false });
});

test('threshold, minimum count, and window are independent', () => {
  const attempts = [bubbles(4, 1, 0), bubbles(1, 1, 0)];
  const options = { lastN: 1, minAttempts: 2, masteryPct: 80 };
  assert.equal(lesson(attempts, 'bubbleGame', options).status, 'mastered');
  assert.equal(lesson([], 'bubbleGame').status, 'none');
});
