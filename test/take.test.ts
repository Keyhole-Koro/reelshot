// recordTake as another tool uses it: its own browser and server, a script with plain Playwright
// clicks, chapters with ids. Needs ffmpeg and Playwright's Chromium. REELSHOT_SKIP_E2E=1 skips it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { recordTake } from "../dist/take.js";

const example = path.join(import.meta.dirname, "..", "example");
let skip: string | false = process.env.REELSHOT_SKIP_E2E === "1" ? "REELSHOT_SKIP_E2E=1" : false;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  skip = "no ffmpeg";
}

const flashes = (page: import("playwright").Page) => page.evaluate(() => (window as unknown as { __reelshot: { flashes: number } }).__reelshot.flashes);

test("recordTake: a plain click flashes the ring once, chapters keep their ids, the video starts on the app", { skip, timeout: 180_000 }, async () => {
  const port = 4181;
  const base = `http://localhost:${port}`;
  const server = spawn(process.execPath, [path.join(example, "serve.ts"), String(port)], { stdio: "ignore" });
  const dir = await mkdtemp(path.join(os.tmpdir(), "reelshot-take-"));
  const browser = await chromium.launch();
  try {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${base}/`)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    const seen: { state?: unknown; plain?: number; afterRecorder?: number; reading?: number[]; button?: { x: number; y: number }; cursor?: { x: number; y: number } | null } = {};
    const report = await recordTake({
      browser,
      viewport: { name: "pc", width: 960, height: 600 },
      dir,
      id: "plain",
      title: "Plain clicks",
      baseUrl: base,
      readingSpeed: { min: 1000 },
      prepareContext: (context) => context.addCookies([{ name: "from", value: "tool", url: base }]),
      prepare: async (page) => ({ cookie: (await page.context().cookies(base))[0]?.value }),
      run: async (r) => {
        seen.state = r.state;
        seen.reading = [r.readingTime("ab"), r.readingTime("x".repeat(200))];
        // Not r.goto: the video should still start on the app.
        await r.page.goto(`${base}/`, { waitUntil: "load" });
        await r.chapter("Add a task", { id: "add", card: false });
        await r.say("A plain Playwright click", { wait: 400 });
        await r.page.locator("#name").fill("Plain");
        await r.page.getByRole("button", { name: "Add" }).click();
        await r.page.waitForTimeout(500);
        seen.plain = await flashes(r.page);
        // The pointer stays where the plain click left it, also on the next page.
        const box = (await r.page.getByRole("button", { name: "Add" }).boundingBox())!;
        seen.button = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await r.page.reload({ waitUntil: "load" });
        await r.page.waitForTimeout(300);
        seen.cursor = await r.page.evaluate(() => {
          const cursor = document.getElementById("reelshot-cursor");
          return cursor ? { x: parseFloat(cursor.style.left), y: parseFloat(cursor.style.top) } : null;
        });
        await r.chapter("The list", { id: "list" });
        await r.click("#list li:last-child");
        seen.afterRecorder = await flashes(r.page);
        await r.say("Done", { wait: 600 });
      },
    });
    assert.ok(report.ok, report.error);
    assert.deepEqual(seen.state, { cookie: "tool" });
    assert.deepEqual(seen.reading, [1000, 4200]);
    assert.equal(seen.plain, 1, "the plain click flashed the ring");
    assert.ok(seen.cursor && Math.abs(seen.cursor.x - seen.button!.x) < 2 && Math.abs(seen.cursor.y - seen.button!.y) < 2, `pointer at ${JSON.stringify(seen.cursor)}, button at ${JSON.stringify(seen.button)}`);
    // Counted on the reloaded page: the recorder's own click does not flash the ring.
    assert.equal(seen.afterRecorder, 0, "the recorder's own click did not flash it");
    assert.deepEqual(report.chapters.map((c) => c.id), ["add", "list"]);
    assert.ok(report.chapters[0]!.t < 1.5, `first chapter at ${report.chapters[0]!.t}s`);
    for (const f of ["video.mp4", "poster.jpg", "timeline.json", "report.json", "sheet.png"]) await access(path.join(dir, f));
    const timeline = JSON.parse(await readFile(path.join(dir, "timeline.json"), "utf8")) as { reel: string; events: { type: string; id?: string }[] };
    assert.equal(timeline.reel, "plain");
    assert.deepEqual(timeline.events.filter((e) => e.type === "chapter").map((e) => e.id), ["add", "list"]);
    const saved = JSON.parse(await readFile(path.join(dir, "report.json"), "utf8")) as { chapters: { id?: string }[] };
    assert.deepEqual(saved.chapters.map((c) => c.id), ["add", "list"]);
  } finally {
    await browser.close();
    server.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test("recordTake: when prepare opens the app, the video starts with the script", { skip, timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "reelshot-take-"));
  const browser = await chromium.launch();
  try {
    const report = await recordTake({
      browser,
      viewport: { name: "pc", width: 640, height: 400 },
      dir,
      id: "prepared",
      // Signing in, say: not part of the video.
      prepare: async (page) => {
        await page.setContent("<h1>Sign in</h1>");
        await page.waitForTimeout(3000);
        await page.goto("data:text/html,<h1>The app</h1><a href='data:text/html,<h1>Two</h1>'>two</a>");
      },
      run: async (r) => {
        await r.chapter("Start", { id: "start", card: false });
        await r.say("The app, signed in", { wait: 1200 });
        await r.page.getByRole("link", { name: "two" }).click();
        await r.page.waitForLoadState("load");
        await r.chapter("Two", { id: "two", card: false });
        await r.say("Page two", { wait: 800 });
      },
    });
    assert.ok(report.ok, report.error);
    assert.deepEqual(report.chapters.map((c) => c.id), ["start", "two"]);
    // What prepare did (3 s and more) is not in the video. The browser may start the video a
    // little late, so the times are only compared with each other.
    assert.ok(report.chapters[0]!.t < 0.5, `start at ${report.chapters[0]!.t}s`);
    assert.ok(report.chapters[1]!.t > report.chapters[0]!.t, JSON.stringify(report.chapters));
    assert.ok(report.duration < 5, `video ${report.duration}s`);
  } finally {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("recordTake: without ffmpeg the take is not ok, and the raw WebM is kept", { skip, timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "reelshot-take-"));
  const empty = await mkdtemp(path.join(os.tmpdir(), "reelshot-nopath-"));
  const browser = await chromium.launch();
  const PATH = process.env.PATH;
  try {
    const report = await recordTake({
      browser,
      viewport: { name: "pc", width: 640, height: 400 },
      dir,
      id: "noffmpeg",
      run: async (r) => {
        await r.page.setContent("<h1>Hello</h1>");
        // ffmpeg is looked up when the take is encoded, after the script.
        process.env.PATH = empty;
        await r.say("Hello", { wait: 300 });
      },
    });
    process.env.PATH = PATH;
    assert.equal(report.ok, false);
    assert.match(report.error ?? "", /ffmpeg/);
    assert.equal(report.files.video, undefined);
    assert.ok(report.files.raw?.startsWith("raw/"), report.files.raw);
    await access(path.join(dir, report.files.raw!));
  } finally {
    process.env.PATH = PATH;
    await browser.close();
    await rm(dir, { recursive: true, force: true });
    await rm(empty, { recursive: true, force: true });
  }
});

test("recordTake: a script that fails still gives a report", { skip, timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "reelshot-take-"));
  const browser = await chromium.launch();
  try {
    const report = await recordTake({
      browser,
      viewport: { name: "pc", width: 640, height: 400 },
      dir,
      id: "broken",
      run: async (r) => {
        await r.page.setContent("<h1>Hello</h1>");
        await r.waitFor("#missing", { timeout: 500 });
      },
    });
    assert.equal(report.ok, false);
    assert.match(report.error ?? "", /wait for #missing/);
    assert.match(report.warnings[0] ?? "", /The take stopped/);
    await access(path.join(dir, "report.json"));
  } finally {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  }
});
