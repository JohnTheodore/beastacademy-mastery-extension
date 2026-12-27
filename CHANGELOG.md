# Changelog

All notable changes to this project are documented here.

## [0.29.0] — 2026-12-27

**Perfect Square Bubbles and other game lessons now use their own scoring data.**
Missing scores appear as a dash. The average still uses recent completed attempts,
so it can differ from the most recent play.

### Changes

- Shared score calculations, chapter IDs, settings defaults and API access across views.
- Prevented repeated table redraws and discarded stale requests after chapter switches.
- Added popup validation, a dashboard shortcut and keyboard-accessible help.
- Removed the empty background worker and external font requests.
- Preserved saved preferences and standardized the default mastery threshold at 85%.
- Added unit and Chromium tests and a reproducible ZIP with a SHA-256 checksum.

### Install or update

Download **beastacademy-mastery-extension.zip** from the release assets and
extract it. Open `brave://extensions` or `chrome://extensions`, enable
**Developer mode** and choose **Load unpacked**. Select the extracted folder
containing `manifest.json`. If already installed, replace the contents of the
existing extension folder, click **Reload** on the extension and refresh the
report tab. GitHub installations require manual updates.

## [0.28] — 2026-03-16

### Changed
- Full code refactor: consistent JSDoc comments, cleaner section structure,
  descriptive variable names throughout `content.js`
- `CHAPTER_MAP` renamed from `BA_LEVEL_CHAPTERS_MAP` for brevity
- `simpleCorrectRate` / `roteCorrectRate` renamed from `computeSimpleCorrectRate` /
  `computeRoteCorrectRate`
- `injectStyles` CSS block expanded with explicit multi-line formatting and comments

### Added
- `LICENSE` file (MIT)
- `CHANGELOG.md`
- `.gitignore`
- `docs/` directory placeholder for screenshots

## [0.27] — 2026-03-16

### Fixed
- Extension no longer injects columns on lesson-detail pages
  (`/progress/2/7/1231`) or level-overview pages (`/progress/2`)
- `sortDebounce` promoted to module scope so `checkUrl()` can cancel it on
  navigation — previously a queued 30 ms timer could fire after navigation and
  inject columns into the wrong page
- Added `cleanupInjection()` call in `checkUrl()` when leaving a chapter page
- Belt-and-suspenders `isChapterProgressUrl()` guard inside the MutationObserver
  callback

## [0.26] — 2026-03-16

### Added
- Best Time column now shows the fastest *below-threshold* attempt in
  yellow/orange/red when no mastery-qualifying attempt exists
- Help modal updated with full colour legend for all column values
- Mastery threshold default changed to 85%

## [0.25] — 2026-03-16

### Fixed
- `ReferenceError: injectSummary is not defined` — function body was not
  inserted by the previous patch script

## [0.24] — 2026-03-16

### Added
- Progress summary bar below the table (coloured segments per lesson)
- Best Time values now show decimal minutes (e.g. `1.2m` instead of `1m`)
- Best Time values now coloured by mastery status (green = at threshold,
  spectrum otherwise)

## [0.23] — 2026-03-16

### Changed
- Switched to React fiber extraction via `page_extract.js` (MAIN world) —
  zero extra HTTP requests, zero added latency
- Column headers now clone BA's own `<th>` elements to inherit hashed CSS
  classes, fixing all previous table layout issues

## [0.22] — 2026-03-16

- Complete DOM injection rewrite from scratch based on measured native table
  metrics; removed Status column temporarily to isolate layout issues

## [0.15–0.21] — 2026-03-16

- Multiple iterations fixing table-layout:auto width fighting, bleeding,
  and column sizing issues

## [0.13] — Initial release

- Basic column injection using BA REST API
- Status dot, Avg score, Best Time columns
- SPA navigation support
