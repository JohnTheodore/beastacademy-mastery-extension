# Beast Academy Mastery Tracker

A Chrome and Brave extension for the Beast Academy parent chapter report.
It adds a mastery status, average score, best time and a chapter summary.
Level overviews and individual lesson pages stay unchanged.

## Install

[Download the latest extension ZIP](https://github.com/JohnTheodore/beastacademy-mastery-extension/releases/latest/download/beastacademy-mastery-extension.zip) · [Release notes and checksums](https://github.com/JohnTheodore/beastacademy-mastery-extension/releases/latest)

1. Extract **beastacademy-mastery-extension.zip** into a permanent folder.
   GitHub also offers source code archives for developers.
2. Open `chrome://extensions` or `brave://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the folder containing `manifest.json`.
4. Sign in to Beast Academy and open a chapter under **Progress**.

**Updates are manual.** Replace the files in the same folder, click **Reload**
on the extension card and refresh open report tabs. Keep the folder at the
same path to preserve the unpacked extension's identity and settings.
No build step or npm install is needed to use the extension.

To verify a download, save the ZIP and its matching `.sha256` file from the
same release in one directory. Run `shasum -a 256 -c beastacademy-mastery-extension.zip.sha256`
on macOS or `sha256sum -c beastacademy-mastery-extension.zip.sha256` on Linux.

## Read the report

| Column | Meaning |
| --- | --- |
| Status | Green means mastered. Red through yellow means below the threshold. Blue means more scored attempts are needed. Gray means no completed attempts or no scores available. |
| Avg | Mean of the available scores within the most recent *N* completed attempts. Each attempt has equal weight. |
| Best Time ≥ Mastery | Fastest fully completed attempt that reached the threshold, across all attempts. If none qualified, the fastest scored time is colored by its score. |

The summary counts visible lessons, excluding the test. Click **?** in the
Mastery header for the legend. A dash indicates missing data. Real zeros count.

Standard lessons measure first-try accuracy. Games use their own counters.
For Perfect Square Bubbles and Prime Bubbles, divide correct captures by
the sum of correct captures, missed targets and incorrect pops. For example,
three captures, one miss and one incorrect pop score 60%. **Most Recent Play**
can include an unfinished game, so its fraction can differ from **Avg**.

Fill drills retain the tracker’s scoring rule. Zero, one and two stars score
60%, 70% and 80% respectively. Three stars use the measured accuracy.

## Settings and dashboard

Use the toolbar popup to change the defaults. Saved settings apply to open
chapter tabs. **Re-inject** refreshes the current report.

| Setting | Default | Range |
| --- | --- | --- |
| Mastery threshold | 85% | 1–100% |
| Last N attempts | 3 | 1–20 |
| Minimum scored completions | 3 | 1–10 |

**Open dashboard** opens the standalone chapter report. It can detect a
student ID from an open Beast Academy tab. Select a student, level and
chapter and choose **Run Report**. The dashboard remembers the last report
locally, including its own threshold and attempt window. These overrides
do not change popup settings. Its **Fastest** column measures the fastest
fully completed attempt regardless of score.

## Data and code

- `shared/config.js` maps level and chapter positions to API IDs, checks URLs
  and validates preferences. `shared/scoring.js` calculates lesson metrics.
- `progress/page-bridge.js` reads the report already loaded by the site from
  React in the page’s main world. The other content scripts run in Chrome’s
  isolated world. `shared/reports.js` normalizes the data and handles the two
  authenticated Beast Academy requests used by the dashboard and as a
  fallback when the page data is unavailable.
- `progress/content.js` handles navigation, cancellation and table observation.
  `progress/view.js` renders the columns, summary and help dialog.
- Chrome sync storage holds popup preferences. Local extension storage holds
  dashboard preferences, including the student ID. The extension does not
  persist report contents or send them to third parties.

## Development

Clone the repository and load its root folder for development. Use Node.js 22 or
newer and Python 3.9 or newer. Playwright is a development dependency only.

```sh
npm ci
npx playwright install chromium --no-shell
npm run check
```

`npm test` runs the unit tests. `npm run test:browser` loads the unpacked
extension in a temporary Chromium profile and intercepts requests with
synthetic data. It needs no account or student records.

`npm run package` writes a reproducible ZIP and checksum in `dist/`. The
packager includes only runtime files and the license. Screenshots, developer
tools and tests stay out of the ZIP.

## Release process

1. Increase the three-part version in `manifest.json` and add a matching
   `## [X.Y.Z]` heading with user-facing notes in `CHANGELOG.md`.
2. Push the changes to `main` and wait for the **Extension** workflow to pass.
3. From that tested commit, run `git tag -a vX.Y.Z -m "Release vX.Y.Z"`
   and `git push origin vX.Y.Z`, substituting the actual version.

Pushing a version tag publishes a GitHub Release. The workflow checks the
version and notes, runs the unit tests and loads the extracted ZIP in
Chromium. A separate job attaches that exact ZIP and checksum to a draft,
then publishes it. Keep published tags and assets unchanged. Ship corrections
under a new version.

[Changelog](CHANGELOG.md) · [MIT license](LICENSE)
