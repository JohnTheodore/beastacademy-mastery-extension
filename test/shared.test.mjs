import test from 'node:test';
import assert from 'node:assert/strict';
import '../shared/config.js';
import '../shared/reports.js';
import '../shared/scoring.js';

const base = 'https://beastacademy.com/parent/students/123/progress/';

test('only supported Beast Academy chapter pages are eligible', () => {
  for (const suffix of ['2', '2/7/1231', '2/7/', '2/13', '0/1', '6/1', '2/1/test']) {
    assert.equal(BAConfig.chapterRoute(base + suffix), null);
  }
  for (const url of [null, 'invalid', base.replace('https:', 'http:') + '3/5',
    base.replace('beastacademy.com', 'other.example') + '3/5']) {
    assert.equal(BAConfig.chapterRoute(url), null);
  }
  assert.equal(BAConfig.chapterRoute(base + '2/7?key=1#section').chapterId, 70);
  assert.equal(BAConfig.chapterRoute(base + '3/5').studentId, 123);
  assert.equal(BAConfig.chapterRoute(base + '5/12').chapterId, 63);
});

test('legacy preferences are normalized, invalid values fall back independently', () => {
  assert.deepEqual(BAConfig.settings({ masteryPct: '83.2', lastN: '4' }),
    { masteryPct: 83.2, lastN: 4, minAttempts: 3 });
  assert.deepEqual(BAConfig.settings({ masteryPct: 101, lastN: 1.5, minAttempts: -1 }), BAConfig.defaults);
});

test('chapter scoring indexes by block ID and excludes tests', () => {
  const report = BAReports.normalize({ 5: { blocks: [{ id: '388', displayName: 'Bubbles' }] } },
    { byBlockNumber: { 2: { blockID: 388 }, test: { blockID: 42 } } });
  const lessons = BAMasteryScoring.scoreChapter(report, BAConfig.defaults);
  assert.equal(lessons.size, 1);
  assert.equal(lessons.get(388).name, 'Bubbles');
  assert.throws(() => BAReports.normalize({}, undefined), /unavailable/);
});
