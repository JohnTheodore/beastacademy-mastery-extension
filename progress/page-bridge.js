// MAIN world. Only return data already loaded by the parent report.
// The isolated script makes any necessary API requests itself.
(() => {
  'use strict';

  function findReport(studentId, chapterId) {
    const root = document.querySelector('.mainHb_wO') ?? document.body;
    const pending = [];
    const seen = new Set();

    // A DOM node can point at the previous React render. Prefer the
    // committed tree, then try the node itself for older React versions.
    function inspect(element) {
      const key = Object.keys(element).find(k =>
        k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance'));
      if (!key) return;
      const fiber = element[key];
      if (!fiber) return;
      let top = fiber;
      while (top.return) top = top.return;
      pending.push(fiber, top.stateNode?.current ?? top);
    }

    inspect(root);
    if (!pending.length) {
      for (const element of document.querySelectorAll('*')) {
        inspect(element);
        if (pending.length) break;
      }
    }

    while (pending.length) {
      const fiber = pending.pop();
      if (!fiber || seen.has(fiber)) continue;
      seen.add(fiber);
      const props = fiber.memoizedProps ?? fiber.pendingProps;
      const chapter = props?.blocksObj?.[chapterId];
      const student = props?.studentBlockResults?.[studentId];
      if (chapter?.blocks && student?.byBlockNumber &&
          (!student.chapterTotals?.chapterID || Number(student.chapterTotals.chapterID) === chapterId)) {
        return { chapters: { [chapterId]: chapter }, byBlockNumber: student.byBlockNumber };
      }
      pending.push(fiber.sibling, fiber.child);
    }
    return null;
  }

  document.addEventListener('__ba_ext_fiber_req__', event => {
    const { studentId, chapterId } = event.detail ?? {};
    const detail = findReport(studentId, chapterId);
    document.dispatchEvent(new CustomEvent('__ba_ext_fiber_resp__', { detail }));
  });
})();
