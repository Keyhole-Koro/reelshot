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
    const seen: { state?: unknown; plain?: number; afterRecorder?: number; reading?: number[] } = {};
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
    assert.equal(seen.afterRecorder, 1, "the recorder's own click did not flash it again");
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
