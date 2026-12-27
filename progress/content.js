(() => {
  'use strict';

  const view = BAProgressView;
  let active = null;
  let frame = null;
  const watch = { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] };
  const observer = new MutationObserver(schedule);

  // CustomEvent dispatch is synchronous across Chrome's script worlds.
  // A missing bridge or a stale React tree falls back to the report API.
  function readPage(route, rows) {
    let detail;
    const receive = event => { detail = event.detail; };
    document.addEventListener('__ba_ext_fiber_resp__', receive, { once: true });
    try {
      document.dispatchEvent(new CustomEvent('__ba_ext_fiber_req__', { detail: route }));
    } finally {
      document.removeEventListener('__ba_ext_fiber_resp__', receive);
    }
    if (!detail?.chapters || !detail.byBlockNumber) return null;
    const report = BAReports.normalize(detail.chapters, detail);
    const ids = [...rows.values()].filter(id => id !== 'test');
    if (ids.some(id => !report.blocks.has(id))) return null;
    if (ids.length && !Object.values(report.byBlockNumber).some(r => report.blocks.has(Number(r?.blockID)))) {
      return null;
    }
    return report;
  }

  async function load(session, rows) {
    const { route, controller } = session;
    try {
      const [settings, report] = await Promise.all([
        BAConfig.loadSettings(),
        readPage(route, rows) ?? BAReports.fetchChapter(route, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      session.settings = settings;
      session.lessons = BAMasteryScoring.scoreChapter(report, settings);
    } catch (error) {
      if (controller.signal.aborted) return;
      session.error = 'Unable to load mastery scores. Refresh the report to retry.';
      console.warn('[BA Mastery]', error.message);
    }
    session.dirty = true;
    schedule();
  }

  function schedule() {
    if (frame === null) frame = requestAnimationFrame(update);
  }

  function update() {
    frame = null;
    const session = active;
    if (!session) return;
    if (session.route.pathname !== location.pathname) return navigate();
    const next = view.readTable(session.route);
    if (next && !session.dirty && view.intact(session.snapshot, next)) return;
    if (!next && !session.snapshot) return;

    // Do not observe our own DOM edits. One frame batches React's row and
    // header replacements, including swaps of the entire table on sorting.
    observer.disconnect();
    try {
      session.snapshot = next;
      session.dirty = false;
      if (!next) return view.clear();
      if (!session.started) {
        session.started = true;
        load(session, next.rows);
      }
      view.render(next, session.lessons, session.settings, session.error);
    } finally {
      observer.observe(document.body, watch);
    }
  }

  function navigate(force = false) {
    const route = BAConfig.chapterRoute(location.href);
    if (!force && active?.route.pathname === route?.pathname) return;
    observer.disconnect();
    if (active) {
      active.controller.abort();
      view.clear();
    }
    active = null;
    if (!route) return;
    active = { route, controller: new AbortController(), settings: BAConfig.defaults };
    observer.observe(document.body, watch);
    schedule();
  }

  // The Navigation API sees pushState calls from the page's MAIN world.
  if (window.navigation) navigation.addEventListener('currententrychange', () => navigate());
  else setInterval(() => navigate(), 400);
  window.addEventListener('pageshow', event => { if (event.persisted) navigate(true); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (active && area === 'sync' && Object.keys(changes).some(key => key in BAConfig.defaults)) {
      navigate(true);
    }
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === 'BA_REINJECT') {
      navigate(true);
      respond({ active: Boolean(active) });
    }
  });
  navigate();
})();
