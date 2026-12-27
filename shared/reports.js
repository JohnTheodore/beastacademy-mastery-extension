'use strict';

globalThis.BAReports = (() => {
  function normalize(chapters, student) {
    if (!student?.byBlockNumber || !chapters) throw new Error('Student report unavailable.');
    const blocks = new Map();
    for (const chapter of Object.values(chapters)) {
      for (const block of chapter.blocks ?? []) blocks.set(Number(block.id), block);
    }
    return { blocks, byBlockNumber: student.byBlockNumber };
  }

  async function post(method, body, signal) {
    const response = await fetch('https://beastacademy.com/api/report/' + method, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw new Error(`Unable to load report (HTTP ${response.status}).`);
    return response.json();
  }

  async function fetchChapter({ chapterId, studentId }, signal) {
    const [metadata, results] = await Promise.all([
      post('getBlocks', { chapterIDs: [chapterId] }, signal),
      post('getBlockResults', { chapterID: chapterId, studentIDs: [studentId] }, signal),
    ]);
    return normalize(metadata.chapters, results.students?.[studentId]);
  }

  return { normalize, fetchChapter };
})();
