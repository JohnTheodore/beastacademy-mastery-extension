# Beast Academy Mastery Tracker

A Chrome/Brave extension that adds three mastery-analysis columns to the
[Beast Academy](https://beastacademy.com) chapter progress table.

![Extension screenshot](docs/screenshot.png)

## What it adds

For each lesson row on a chapter progress page
(`/parent/students/{id}/progress/{level}/{chapter}`), the extension injects:

| Column | Description |
|---|---|
| **Status** | Colour-coded dot: green = mastered, yellow/orange/red = needs work, blue = in progress, gray = not started |
| **Avg** | Average score across the last *N* completed attempts (configurable) |
| **Best Time ≥ Mastery** | Fastest fully-completed attempt that scored at or above the mastery threshold. If no qualifying attempt exists, shows the best below-threshold time in yellow/orange/red |

A progress bar summary is also injected below the table, showing one coloured
segment per lesson.

Click the **?** icon in the "Mastery" group header for a full legend.

## Installation

> The extension is not yet on the Chrome Web Store. Install it manually:

1. Download or clone this repository.
2. Open `chrome://extensions` (or `brave://extensions`).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this folder.

## Configuration

Click the extension icon in the toolbar to open the settings popup:

| Setting | Default | Description |
|---|---|---|
| Mastery threshold | 85% | Minimum average score to count as mastered |
| Last N attempts | 3 | How many most-recent completed attempts to average |
| Min attempts required | 3 | Completed attempts needed before status is finalised |

## How it works

The extension uses two content scripts:

- **`page_extract.js`** (MAIN world) — walks React's fiber tree to read the
  student data BA has already loaded into memory. Zero extra HTTP requests,
  zero added latency.
- **`content.js`** (isolated world) — scores the data, injects the columns,
  and handles SPA navigation.

If fiber extraction fails (e.g. after a BA front-end refactor), the extension
falls back to BA's two REST endpoints (`getBlocks` / `getBlockResults`).

## Pages where the extension activates

| URL pattern | Activates? |
|---|---|
| `/progress/2/7` — chapter page | ✅ Yes |
| `/progress/2/7/1231` — lesson detail | ❌ No |
| `/progress/2` — level overview | ❌ No |

## Development

No build step required — plain ES2020 JavaScript.

```
ba-mastery-extension/
├── manifest.json        # MV3 extension manifest
├── content.js           # Isolated-world: scoring, DOM injection, navigation
├── page_extract.js      # MAIN-world: React fiber data bridge
├── background.js        # Service worker: relays popup → content script messages
├── popup.html/js        # Settings popup UI
├── ba-core.js           # Shared scoring utilities (used by dashboard)
├── dashboard.html/js/css# Optional multi-student dashboard page
└── icons/               # Extension icons (16, 48, 128 px)
```

To test a change: edit the file, go to `chrome://extensions`, click the
refresh icon on the extension card, then reload the Beast Academy tab.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

MIT — see [LICENSE](LICENSE).
