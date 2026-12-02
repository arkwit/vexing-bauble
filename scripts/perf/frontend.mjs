// Measures the frontend in a headless Chrome (PERFORMANCE.md, P0).
//
// Start the measuring setup first (node scripts/perf/serve.mjs), then:
//
//   node scripts/perf/frontend.mjs [--base http://localhost:3001] [--json out.json] [--read-only]
//
// Chrome or Edge is found in the usual places; CHROME_PATH names another one.
//
// What is measured:
// - Page loads of /, /collection, /trade and /print: the first one in a fresh
//   browser profile and the best of two reloads. "Bereit" is when the page is
//   shown and the main thread has been free of long tasks (> 50 ms) for a
//   second, measured from the start of the navigation; "Erste Antwort" is the
//   first byte of the HTML; its size is the one transferred (compressed).
// - "For trade" in a card's dialog: from the click until the button shows the
//   new state on screen.
// - Typing "d" into the grid's search: until the letter is on screen and until
//   the result count has changed; after the rest of "dragon", clearing the
//   search until the count is back.
// - Six page changes through the side menu, with the bytes each received,
//   then DOM nodes and JS heap after a garbage collection; then two changes
//   back to pages visited before.
//
// The measurement changes the database: "For trade" is clicked twice, so the
// copy ends where it started, but History records both. Measure a copy only,
// never the real collection: without --read-only, only the measuring setup's
// frontend (port 3001) is measured. --read-only leaves "For trade" out and
// changes nothing, e.g. to measure the app on the Raspberry Pi.
import { existsSync, writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const MEASURING_SETUP = "http://localhost:3001";
const options = parseArguments(process.argv.slice(2));
const base = (options.base ?? MEASURING_SETUP).replace(/\/+$/, "");
const QUIET_MS = 1000;

if (!("read-only" in options) && ![MEASURING_SETUP, "http://127.0.0.1:3001"].includes(base)) {
  console.error(
    `${base} is not the measuring setup (${MEASURING_SETUP}), and measuring "For trade" ` +
      "would change its database: add --read-only."
  );
  process.exit(2);
}

function parseArguments(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 1) {
    if (args[index].startsWith("--")) {
      // A switch without a value, like --read-only, is followed by the next
      // option or nothing.
      const value = args[index + 1];
      const isSwitch = value === undefined || value.startsWith("--");
      parsed[args[index].slice(2)] = isSwitch ? true : value;
      index += isSwitch ? 0 : 1;
    }
  }
  return parsed;
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) {
    console.error("No Chrome found. Set CHROME_PATH to chrome.exe.");
    process.exit(1);
  }
  return found;
}

// Runs in every document before the app: keeps the end of the last long
// task, which tells when the page has settled.
function watchLongTasks() {
  window.__perf = { lastLongTaskEnd: 0 };
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.__perf.lastLongTaskEnd = Math.max(
        window.__perf.lastLongTaskEnd,
        entry.startTime + entry.duration
      );
    }
  }).observe({ type: "longtask", buffered: true });
}

async function newPage(context) {
  const page = await context.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.evaluateOnNewDocument(watchLongTasks);
  return page;
}

// Waits until no long task has run for QUIET_MS and returns the end of the
// last one (performance.now() time), or `shownAt` if that is later.
function settle(page, shownAt) {
  return page.evaluate(
    (quiet, shown) =>
      new Promise((resolve) => {
        const check = () => {
          const end = Math.max(window.__perf.lastLongTaskEnd, shown);
          if (performance.now() - end >= quiet) {
            resolve(end);
          } else {
            setTimeout(check, 100);
          }
        };
        check();
      }),
    QUIET_MS,
    shownAt
  );
}

// The workspace of the page, not the loading placeholder before it.
const WORKSPACE = "main.workspace-shell";

async function loadPage(page, route) {
  await page.goto(base + route, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.waitForSelector(WORKSPACE, { timeout: 120_000 });
  const shownAt = await page.evaluate(() => performance.now());
  const ready = await settle(page, shownAt);
  const navigation = await page.evaluate(() => {
    const entry = performance.getEntriesByType("navigation")[0];
    return {
      firstByte: entry.responseStart,
      transferred: entry.encodedBodySize,
      unpacked: entry.decodedBodySize,
    };
  });
  return {
    readyMs: Math.round(ready),
    firstByteMs: Math.round(navigation.firstByte),
    htmlBytes: navigation.transferred,
    htmlUnpackedBytes: navigation.unpacked,
    ...(await memory(page)),
  };
}

// DOM nodes (text nodes included, hidden pages too) and JS heap, after a
// garbage collection so that nodes and objects no longer used do not count.
async function memory(page) {
  const session = await page.createCDPSession();
  await session.send("HeapProfiler.enable");
  await session.send("HeapProfiler.collectGarbage");
  await session.send("Performance.enable");
  const { metrics } = await session.send("Performance.getMetrics");
  await session.detach();
  const metric = (name) => metrics.find((entry) => entry.name === name).value;
  return { nodes: metric("Nodes"), heapBytes: metric("JSHeapUsedSize") };
}

// Elapsed time from the last mark (set by an event listener) until the frame
// after `condition` became true has been painted.
async function untilPainted(page, condition, ...args) {
  await page.waitForFunction(condition, { polling: "raf", timeout: 60_000 }, ...args);
  return page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() =>
          setTimeout(() => resolve(Math.round(performance.now() - window.__perf.mark)))
        )
      )
  );
}

function markNext(page, eventName) {
  return page.evaluate((name) => {
    document.addEventListener(name, () => (window.__perf.mark = performance.now()), {
      capture: true,
      once: true,
    });
  }, eventName);
}

async function measurePageLoads(browser) {
  const results = [];
  for (const route of ["/", "/collection", "/trade", "/print"]) {
    const context = await browser.createBrowserContext();
    const page = await newPage(context);
    const first = await loadPage(page, route);
    const reloads = [await loadPage(page, route), await loadPage(page, route)];
    const best = reloads.reduce((a, b) => (a.readyMs <= b.readyMs ? a : b));
    results.push({ route, first, best });
    await context.close();
  }
  return results;
}

async function measureForTrade(browser) {
  const context = await browser.createBrowserContext();
  const page = await newPage(context);
  await loadPage(page, "/collection");
  await page.click(".card-art-button");
  const toggle = ".copy-controls button[aria-pressed]";
  await page.waitForSelector(toggle);
  const timings = [];
  for (let round = 0; round < 2; round += 1) {
    const before = await page.$eval(toggle, (button) => button.textContent.trim());
    await markNext(page, "click");
    await page.click(toggle);
    timings.push(
      await untilPainted(
        page,
        (selector, text) => {
          const button = document.querySelector(selector);
          return button && !button.disabled && button.textContent.trim() !== text;
        },
        toggle,
        before
      )
    );
  }
  await context.close();
  // The first click marks, the second one unmarks the copy again.
  return { markMs: timings[0], unmarkMs: timings[1] };
}

async function measureSearch(browser) {
  const context = await browser.createBrowserContext();
  const page = await newPage(context);
  await loadPage(page, "/collection");
  const input = 'input[aria-label="Search card names"]';
  const countText = () => document.querySelector(".result-count")?.textContent;
  const initialCount = await page.evaluate(countText);

  // The letter on screen: the first frame after the input event.
  await page.evaluate((selector) => {
    const field = document.querySelector(selector);
    field.addEventListener(
      "input",
      () =>
        requestAnimationFrame(() =>
          setTimeout(() => (window.__perf.letterShown = performance.now()))
        ),
      { once: true }
    );
  }, input);
  await page.focus(input);
  await markNext(page, "keydown");
  await page.keyboard.type("d");
  const resultsMs = await untilPainted(
    page,
    (text) => document.querySelector(".result-count")?.textContent !== text,
    initialCount
  );
  const letterMs = await page.evaluate(() =>
    Math.round(window.__perf.letterShown - window.__perf.mark)
  );
  await settle(page, 0);

  // The rest of a word, so that clearing brings back nearly every tile.
  await page.keyboard.type("ragon");
  await settle(page, 0);
  await markNext(page, "click");
  await page.click(".clear-search");
  const clearMs = await untilPainted(
    page,
    (text) => document.querySelector(".result-count")?.textContent === text,
    initialCount
  );
  await context.close();
  return { letterMs, resultsMs, clearMs };
}

async function measurePageChanges(browser) {
  const context = await browser.createBrowserContext();
  const page = await newPage(context);
  await loadPage(page, "/");
  // Bytes received per page change: a page that reloads the collection
  // receives it in full.
  const network = await page.createCDPSession();
  await network.send("Network.enable");
  let received = 0;
  network.on("Network.loadingFinished", (event) => (received += event.encodedDataLength));

  async function change(target) {
    received = 0;
    // Pages left behind stay in the document, hidden; use the visible menu.
    await page.evaluate((href) => {
      const link = [...document.querySelectorAll(`a.side-navigation-link[href="${href}"]`)].find(
        (candidate) => candidate.offsetParent !== null
      );
      window.__perf.mark = performance.now();
      link.click();
    }, target);
    await page.waitForFunction(
      (href) =>
        [...document.querySelectorAll('a.side-navigation-link[aria-current="page"]')].some(
          (link) => link.getAttribute("href") === href && link.offsetParent !== null
        ),
      { timeout: 60_000 },
      target
    );
    const shownAt = await page.evaluate(() => performance.now());
    const settled = await settle(page, shownAt);
    const start = await page.evaluate(() => window.__perf.mark);
    return { target, ms: Math.round(settled - start), bytes: received };
  }

  const changes = [];
  for (const target of ["/collection", "/trade", "/print", "/unassigned", "/history", "/"]) {
    changes.push(await change(target));
  }
  const { nodes, heapBytes } = await memory(page);
  // Back to pages visited before, with nothing changed in between.
  const revisits = [await change("/collection"), await change("/trade")];
  await context.close();
  return { changes, revisits, nodes, heapBytes };
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(2).replace(".", ",")} s`;
}

function megabytes(bytes) {
  return `${(bytes / 1_000_000).toFixed(1).replace(".", ",")} MB`;
}

function thousands(count) {
  return count.toLocaleString("de-DE");
}

const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: true,
});
try {
  const pageLoads = await measurePageLoads(browser);
  const forTrade = "read-only" in options ? null : await measureForTrade(browser);
  const search = await measureSearch(browser);
  const pageChanges = await measurePageChanges(browser);

  console.log(`\nFrontend ${base}\n`);
  console.log("| Seite | Bereit (1. / beste) | Erste Antwort | HTML (entpackt) | DOM-Knoten | JS-Heap |");
  console.log("|---|---|---|---|---|---|");
  for (const { route, first, best } of pageLoads) {
    console.log(
      `| \`${route}\` | ${seconds(first.readyMs)} / ${seconds(best.readyMs)} | ` +
        `${first.firstByteMs} ms | ${megabytes(first.htmlBytes)} (${megabytes(first.htmlUnpackedBytes)}) | ` +
        `${thousands(first.nodes)} | ${megabytes(first.heapBytes)} |`
    );
  }
  console.log("");
  console.log(
    forTrade
      ? `„For trade“ bis sichtbar: ${seconds(forTrade.markMs)} (zurück: ${seconds(forTrade.unmarkMs)})`
      : "„For trade“: nicht gemessen (--read-only)"
  );
  console.log(
    `Suche: Zeichen sichtbar ${seconds(search.letterMs)}, Treffer ${seconds(search.resultsMs)}, ` +
      `Leeren ${seconds(search.clearMs)}`
  );
  const describe = (changes) =>
    changes.map(({ target, ms, bytes }) => `${target} ${seconds(ms)} (${megabytes(bytes)})`).join(", ");
  console.log(`Seitenwechsel (empfangen): ${describe(pageChanges.changes)}`);
  console.log(`Wieder besucht: ${describe(pageChanges.revisits)}`);
  console.log(
    `Nach 6 Seitenwechseln: ${thousands(pageChanges.nodes)} DOM-Knoten, ` +
      `${megabytes(pageChanges.heapBytes)} JS-Heap`
  );

  if (options.json) {
    writeFileSync(
      options.json,
      JSON.stringify({ base, pageLoads, forTrade, search, pageChanges }, null, 2)
    );
  }
} finally {
  await browser.close();
}
