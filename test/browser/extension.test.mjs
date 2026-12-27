import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const root = process.env.BA_EXTENSION_DIR ?? process.cwd();
const id = createHash('sha256').update(root).digest('hex').slice(0, 32)
  .replace(/./g, hex => String.fromCharCode(97 + parseInt(hex, 16)));
const extension = 'chrome-extension://' + id;
const origin = 'https://beastacademy.com';
const path = '/parent/students/1/progress/3/5';
const blocks = [{ id: 388, displayName: 'Perfect Square Bubbles', setList: { resultType: 'bubbleGame' } }];
const results = [[1,0,0,120], [3,1,1,40], [4,1,0,90]].map(([c,m,w,timeSpent]) => ({
  finishStatus: 'completed', setNumber: 'G', timeSpent, percentComplete: 1,
  progress: { problems: [{ customState: {
    squaresCaptured: Array(c).fill(4), squaresMissed: Array(m).fill(9), nonSquaresCaptured: Array(w).fill(3),
  } }] },
}));
const student = { byBlockNumber: { 2: { blockID: 388, results } } };
const props = { blocksObj: { 5: { blocks } }, studentBlockResults: { 1: student } };
const table = `<table><thead><tr><th colspan="3">Lessons</th><th>Attempts</th></tr>
  <tr><th></th><th></th><th></th><th>First</th></tr></thead><tbody>
  <tr><td><a href="${path}/388">Bubbles</a></td><td></td><td></td><td>1/1</td></tr>
  <tr><td><a href="${path}/test">Test</a></td></tr></tbody></table>`;
let browser;
const errors = [];

before(async () => {
  browser = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
  });
  browser.setDefaultTimeout(5000);
  browser.on('weberror', e => errors.push(e.error().message));
  await browser.route('https://**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.endsWith('/getBlocks')) return route.fulfill({ json: { chapters: props.blocksObj } });
    if (url.pathname.endsWith('/getBlockResults')) return route.fulfill({ json: { students: props.studentBlockResults } });
    const bridge = url.search ? '' : `<script>document.body.__reactFiber$test = { memoizedProps: ${JSON.stringify(props)} };</script>`;
    return route.fulfill({ contentType: 'text/html', body: '<body>' + table + bridge + '</body>' });
  });
});

after(async () => {
  await browser?.close();
  assert.deepEqual(errors, []);
});

async function waitScore(page, expected) {
  await page.waitForFunction(value =>
    document.querySelectorAll('tbody tr:first-child .ba-ext-cell')[1]?.textContent === value, expected);
}

test('page bridge, help, sorting, table replacement and navigation', async () => {
  const page = await browser.newPage();
  let requests = 0;
  page.on('request', r => { if (r.url().includes('/api/report/')) requests++; });
  await page.goto(origin + path);
  await waitScore(page, '80.0%');
  assert.deepEqual(await page.locator('.ba-ext-cell').allTextContents(), ['✗','80.0%','2.0m','—','—','—']);
  await page.click('.ba-ext-help-button');
  await page.waitForSelector('dialog[open]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog', { state: 'detached' });
  await page.evaluate(() => {
    const body = document.querySelector('tbody');
    body.append(body.firstElementChild);
  });
  await page.waitForFunction(() => document.querySelector('tbody tr:last-child .ba-ext-dot'));
  await page.evaluate(html => { document.querySelector('table').outerHTML = html; }, table);
  await waitScore(page, '80.0%');
  assert.equal(await page.locator('.ba-ext-header-group').count(), 1);
  assert.equal(requests, 0);
  // After React settles, the extension must not redraw its own edits.
  const writes = await page.evaluate(async () => {
    let writes = 0;
    const observer = new MutationObserver(() => writes++);
    observer.observe(document.querySelector('tbody'), { childList: true, subtree: true });
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    observer.disconnect();
    return writes;
  });
  assert.equal(writes, 0);
  await page.evaluate(() => history.pushState({}, '', location.pathname + '/388'));
  await page.waitForSelector('.ba-ext-cell', { state: 'detached' });
  await page.evaluate(url => history.replaceState({}, '', url), path);
  await waitScore(page, '80.0%');
  await page.close();
});

test('REST fallback, popup validation and live settings refresh', async () => {
  const page = await browser.newPage();
  await page.goto(origin + path + '?api');
  await waitScore(page, '80.0%');
  const popup = await browser.newPage();
  await popup.goto(extension + '/popup.html');
  await popup.waitForSelector('#btnSave:enabled');
  assert.equal(await popup.inputValue('#masteryPct'), '85');
  await popup.fill('#lastN', '0');
  await popup.click('#btnSave');
  assert.equal(await popup.evaluate(() => document.querySelector('#lastN').validity.valid), false);
  await popup.fill('#lastN', '1');
  await popup.click('#btnSave');
  await popup.waitForSelector('#savedFlash:visible');
  await waitScore(page, '100.0%');
  await popup.evaluate(() => chrome.storage.sync.clear());
  await waitScore(page, '80.0%');
  await popup.close();
  await page.close();
});

test('dashboard uses the same score and respects the report threshold', async () => {
  const page = await browser.newPage();
  const popup = await browser.newPage();
  await popup.goto(extension + '/popup.html');
  const link = await popup.locator('a.dashboard').evaluate(a => a.href);
  await popup.close();
  await page.goto(link);
  await page.waitForSelector('#run-btn:enabled');
  await page.fill('#student-id', '1');
  await page.selectOption('#level-select', 'L3');
  await page.selectOption('#chapter-select', '5');
  await page.fill('#threshold', '80');
  await page.click('#run-btn');
  assert.equal(await page.locator('.score-num').textContent(), '80.0%');
  assert.equal(await page.locator('#sum-mastered').textContent(), '1');
  assert.equal(await page.locator('.dot-green').count(), 2);
  await page.setViewportSize({ width: 390, height: 760 });
  for (const selector of ['#summary', '#results-wrap']) {
    assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth));
  }
  await page.close();
});

test('switching chapters while a report is pending discards the late response', async () => {
  const page = await browser.newPage();
  const pending = page.waitForRequest('**/getBlockResults');
  const release = Promise.withResolvers();
  await page.route('**/getBlockResults', async route => {
    await release.promise;
    await route.fulfill({ json: { students: props.studentBlockResults } });
  });
  await page.goto(origin + path + '?delayed');
  await pending;
  const nextPath = path.replace('/3/5', '/3/6');
  const next = {
    blocksObj: { 6: { blocks: [{ id: 42, lessonType: 'gameDrill' }] } },
    studentBlockResults: { 1: { byBlockNumber: { 1: { blockID: 42, results: [results[0]] } } } },
  };
  await page.evaluate(({ nextPath, next, html }) => {
    history.pushState({}, '', nextPath);
    document.body.__reactFiber$test = { memoizedProps: next };
    document.body.innerHTML = html;
  }, { nextPath, next, html: table.replaceAll(path, nextPath).replace('/388', '/42') });
  await waitScore(page, '100.0%');
  release.resolve();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.ba-ext-cell').nth(1).textContent(), '100.0%');
  await page.close();
});

test('failed requests display an error and a manual refresh recovers', async () => {
  const page = await browser.newPage();
  await page.route('**/getBlockResults', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto(origin + path + '?failure');
  await waitScore(page, '!');
  const popup = await browser.newPage();
  await popup.goto(extension + '/popup.html');
  const response = await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://beastacademy.com/*' });
    return chrome.tabs.sendMessage(tab.id, { type: 'BA_REINJECT' });
  });
  assert.equal(response.active, true);
  await waitScore(page, '80.0%');
  await popup.close();
  await page.close();
});
