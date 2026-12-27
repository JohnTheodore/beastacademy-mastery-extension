// Loaded as a classic script in the extension's isolated world and
// the dashboard. Neither context needs access to the page's globals.
'use strict';

globalThis.BAMasteryScoring = (() => {
  const gameTypes = new Set([
    'arithmeticDrill', 'fillDrill', 'flashcardDrill', 'multiplicationChart',
    'ropeClimbDrill', 'snowballGame',
  ]);

  function rate(correct, total) {
    if (!Number.isInteger(correct) || !Number.isInteger(total) ||
        total <= 0 || correct < 0 || correct > total) return null;
    return correct / total;
  }

  function scoreAttempt(attempt, block) {
    const problems = attempt.progress?.problems;
    const first = problems?.[0];
    if (!first) return null;

    const type = block?.setList?.resultType;
    const state = first.customState ?? {};

    // Bubble games report captures, misses and incorrect pops, not trials.
    // The state also identifies the game when block metadata is unavailable.
    if (type === 'bubbleGame' || state.squaresCaptured !== undefined) {
      const { squaresCaptured, squaresMissed, nonSquaresCaptured } = state;
      if (![squaresCaptured, squaresMissed, nonSquaresCaptured].every(Array.isArray)) return null;
      return rate(squaresCaptured.length,
        squaresCaptured.length + squaresMissed.length + nonSquaresCaptured.length);
    }

    if (attempt.setNumber !== 'G' && block?.lessonType !== 'gameDrill' && !gameTypes.has(type)) {
      const correct = problems.filter(q => q.outcome === 'correct' && q.trials?.length === 1);
      return correct.length / problems.length;
    }

    // Preserve the tracker's star-based scores for fill drills below three stars.
    if (type === 'fillDrill') {
      const adjusted = { 0: 0.6, 1: 0.7, 2: 0.8 }[attempt.stars];
      if (adjusted !== undefined) return adjusted;
      return rate(state.numCorrect, state.numReactions ?? first.trials?.length);
    }

    // Use each game's report counter. Older results and multiplication
    // charts can have only the trial history.
    if (Number.isInteger(state.numProblemsStart) && Number.isInteger(state.numProblemsRemaining)) {
      return rate(state.numCorrect, state.numProblemsStart - state.numProblemsRemaining);
    }
    const total = state.numReactions ?? state.submissions ?? state.totalProblems ?? first.trials?.length;
    return rate(state.numCorrect, total);
  }

  // Reports arrive newest first. Keep the original attempt window even if
  // some entries cannot be scored. Best time considers the entire history.
  function scoreLesson(results, block, settings = BAConfig.defaults) {
    const { lastN, minAttempts, masteryPct } = settings;
    const threshold = masteryPct / 100;
    const recent = [];
    let count = 0;
    let scoredCount = 0;
    let fastest = null;
    let best = null;
    let points = 0;
    let lastTime = null;

    for (const attempt of results) {
      const earned = Number(attempt.pointsEarned ?? attempt.xpEarned);
      if (Number.isFinite(earned)) points += earned;
      const complete = attempt.finishStatus === 'completed';
      const seconds = Number(attempt.timeSpent);
      const timed = attempt.percentComplete === 1 && seconds > 0 && Number.isFinite(seconds);
      if (!complete && !timed) continue;
      const score = scoreAttempt(attempt, block);
      if (complete) {
        if (count === 0) lastTime = attempt.finishedAt?.slice(0, 10) ?? null;
        count++;
        if (score !== null) scoredCount++;
        if (recent.length < lastN) recent.push(score);
      }
      if (!timed) continue;
      if (fastest === null || seconds < fastest) fastest = seconds;
      if (score === null) continue;

      // Prefer qualifying attempts, breaking ties on elapsed time.
      const qualifies = score >= threshold;
      if (!best || (qualifies && !best.qualifies) ||
          (qualifies === best.qualifies && seconds < best.seconds)) {
        best = { seconds, score, qualifies };
      }
    }

    const scores = recent.filter(score => score !== null);
    const avgScore = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    let status = 'none';
    if (count > 0) {
      if (avgScore === null) status = 'unavailable';
      else if (scoredCount < minAttempts) status = 'progress';
      else status = avgScore >= threshold ? 'mastered' : 'needswork';
    }
    return { status, avgScore, recent, count, scoredCount, best, fastest, points, lastTime };
  }

  function scoreChapter({ byBlockNumber, blocks }, settings) {
    const lessons = new Map();
    for (const [key, entry] of Object.entries(byBlockNumber)) {
      if (key === 'test' || !entry?.blockID) continue;
      const id = Number(entry.blockID);
      const block = blocks.get(id);
      const metrics = scoreLesson(entry.results ?? [], block, settings);
      lessons.set(id, { ...metrics, name: block?.displayName ?? `Lesson ${key}` });
    }
    return lessons;
  }

  function percent(score) {
    return score === null ? '—' : (score * 100).toFixed(1) + '%';
  }

  function duration(seconds) {
    if (seconds === null) return '—';
    return seconds < 60 ? Math.round(seconds) + 's' : (seconds / 60).toFixed(1) + 'm';
  }

  return { scoreLesson, scoreChapter, percent, duration };
})();
