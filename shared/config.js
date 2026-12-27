'use strict';

// Classic scripts keep the extension directly installable without a bundler.
// The URL uses a chapter's position within a level. API IDs are not sequential across levels.
globalThis.BAConfig = (() => {
  const chapters = {
    L1: [
      [78, 'Counting'],
      [79, 'Shapes'],
      [80, 'Comparing'],
      [81, 'Addition'],
      [82, 'Subtraction'],
      [83, 'Categories'],
      [84, 'Addition & Subtraction'],
      [85, 'Comparing'],
      [86, 'Patterns'],
      [87, 'Big Numbers'],
      [88, 'Measurement'],
      [89, 'Problem Solving'],
    ],
    L2: [
      [64, 'Place Value'],
      [65, 'Comparing'],
      [66, 'Addition'],
      [67, 'Subtraction'],
      [68, 'Expressions'],
      [69, 'Problem Solving'],
      [70, 'Measurement'],
      [71, 'Strategies (+ & -)'],
      [72, 'Odds & Evens'],
      [73, 'Big Numbers'],
      [74, 'Algorithms (+ & -)'],
      [75, 'Problem Solving'],
    ],
    L3: [
      [1, 'Shapes'],
      [2, 'Skip-Counting'],
      [3, 'Perimeter & Area'],
      [4, 'Multiplication'],
      [5, 'Perfect Squares'],
      [6, 'The Distributive Property'],
      [7, 'Variables'],
      [8, 'Division'],
      [9, 'Measurement'],
      [10, 'Fractions'],
      [11, 'Estimation'],
      [12, 'Area'],
    ],
    L4: [
      [14, 'Shapes'],
      [15, 'Multiplication'],
      [16, 'Exponents'],
      [17, 'Counting'],
      [18, 'Division'],
      [19, 'Logic'],
      [20, 'Factors'],
      [21, 'Fractions (+ & -)'],
      [22, 'Integers'],
      [23, 'Fractions (\u00d7 & \u00f7)'],
      [24, 'Decimals'],
      [25, 'Probability'],
    ],
    L5: [
      [52, '3D Solids'],
      [53, 'Integers'],
      [54, 'Expressions & Equations'],
      [55, 'Statistics'],
      [56, 'Factors & Multiples'],
      [57, 'Fractions'],
      [58, 'Sequences'],
      [59, 'Ratios & Rates'],
      [60, 'Decimals'],
      [61, 'Percents'],
      [62, 'Square Roots'],
      [63, 'Exponents'],
    ],
  };

  const defaults = Object.freeze({ masteryPct: 85, lastN: 3, minAttempts: 3 });

  function settings(input = {}) {
    function number(key, max, scale = 1) {
      const value = Number(input[key]);
      return value >= 1 && value <= max && Number.isInteger(value * scale)
        ? value : defaults[key];
    }
    return {
      masteryPct: number('masteryPct', 100, 10),
      lastN: number('lastN', 20),
      minAttempts: number('minAttempts', 10),
    };
  }

  async function loadSettings() {
    return settings(await chrome.storage.sync.get(defaults));
  }

  function chapterRoute(url) {
    if (!URL.canParse(url)) return null;
    const { origin, pathname } = new URL(url);
    if (origin !== 'https://beastacademy.com') return null;
    const match = pathname.match(/^\/parent\/students\/(\d+)\/progress\/(\d+)\/(\d+)$/);
    if (!match) return null;
    const [, student, level, chapter] = match;
    const chapterId = chapters['L' + level]?.[Number(chapter) - 1]?.[0];
    if (!chapterId) return null;
    return { studentId: Number(student), chapterId, pathname };
  }

  function studentIdFromUrl(url) {
    return Number(url?.match(/^https:\/\/beastacademy\.com\/parent\/students\/(\d+)\//)?.[1]) || null;
  }

  return { chapters, defaults, settings, loadSettings, chapterRoute, studentIdFromUrl };
})();
