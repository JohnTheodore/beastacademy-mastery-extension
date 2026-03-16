/**
 * page_extract.js — React Fiber Data Bridge
 *
 * Runs in the MAIN world (declared via "world": "MAIN" in manifest.json), which
 * means it shares the page's JavaScript heap and can access React's internal
 * fiber tree via the __reactFiber* keys that React attaches to DOM elements.
 *
 * Content scripts run in an isolated world and cannot see those keys, so this
 * file acts as a bridge: it listens for a CustomEvent from content.js, walks
 * the fiber tree to find the pre-loaded student data, and dispatches the result
 * back via a second CustomEvent.
 *
 * Event protocol (both events fire on `document`):
 *   Request  -> '__ba_ext_fiber_req__'   detail: { studentId: string }
 *   Response -> '__ba_ext_fiber_resp__'  detail: { ok: boolean, byBlockNumber?, setListMap?, error? }
 *
 * Why fiber extraction instead of API calls?
 *   Beast Academy loads all the data needed to render the progress table before
 *   the table is shown. That data lives in React component props. Reading it
 *   directly means zero additional HTTP requests and zero latency.
 */

(function () {
  'use strict';

  const EVENT_REQ  = '__ba_ext_fiber_req__';
  const EVENT_RESP = '__ba_ext_fiber_resp__';

  // ── Fiber tree walker ──────────────────────────────────────────────────────

  /**
   * Finds a React fiber root element on the page.
   * Tries known stable selectors first, then falls back to a full DOM scan.
   */
  function findFiberRoot() {
    const candidates = [
      document.querySelector('.mainHb_wO'), // BA main content wrapper
      document.body,
    ];
    for (const el of candidates) {
      if (!el) continue;
      const key = getFiberKey(el);
      if (key) return { el, key };
    }
    // Full DOM scan fallback (robust against class name changes)
    for (const el of document.querySelectorAll('*')) {
      const key = getFiberKey(el);
      if (key) return { el, key };
    }
    return null;
  }

  function getFiberKey(el) {
    return Object.keys(el).find(k =>
      k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance')
    ) ?? null;
  }

  /**
   * Walks the fiber tree depth-first looking for a component whose props
   * contain both `studentBlockResults` and `blocksObj`.
   * Depth limit of 60 prevents runaway traversal.
   */
  function findPropsNode(fiber, depth) {
    if (!fiber || depth > 60) return null;
    const props = fiber.memoizedProps || fiber.pendingProps;
    if (props && props.studentBlockResults && props.blocksObj) return props;
    return findPropsNode(fiber.child, depth + 1)
        || findPropsNode(fiber.sibling, depth);
  }

  // ── Data extraction ────────────────────────────────────────────────────────

  function extractData(studentId) {
    const root = findFiberRoot();
    if (!root) return { ok: false, error: 'No React fiber root found on page' };

    const props = findPropsNode(root.el[root.key], 0);
    if (!props) return { ok: false, error: 'Could not find studentBlockResults in fiber tree' };

    // Flatten blocksObj (keyed by chapter ID) into a map keyed by block ID
    const setListMap = {};
    for (const chapter of Object.values(props.blocksObj || {})) {
      for (const block of (chapter.blocks || [])) {
        setListMap[block.id] = block;
      }
    }

    const studentResults = (props.studentBlockResults || {})[String(studentId)];
    if (!studentResults) {
      return { ok: false, error: 'No results found for student ID ' + studentId };
    }

    return {
      ok: true,
      byBlockNumber: studentResults.byBlockNumber || {},
      setListMap,
    };
  }

  // ── Event listener ─────────────────────────────────────────────────────────

  document.addEventListener(EVENT_REQ, function (event) {
    const studentId = String(event.detail && event.detail.studentId || '');
    let payload;
    try {
      payload = extractData(studentId);
    } catch (err) {
      payload = { ok: false, error: String(err) };
    }
    document.dispatchEvent(new CustomEvent(EVENT_RESP, { detail: payload }));
  });

})();
