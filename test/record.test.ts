// Records the example end to end: needs ffmpeg and Playwright's Chromium. REELSHOT_SKIP_E2E=1 skips it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "../dist/config.js";
import { record } from "../dist/runner.js";

const example = path.join(import.meta.dirname, "..", "example");
let skip: string | false = process.env.REELSHOT_SKIP_E2E === "1" ? "REELSHOT_SKIP_E2E=1" : false;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  skip = "no ffmpeg";
}

test("records the example: video, captions, chapters, stills, sheet, timeline", { skip, timeout: 240_000 }, async () => {
  const config = await loadConfig(example);
  const lines: string[] = [];
  const reports = await record(config, { only: ["tasks"], viewport: "pc", log: (l) => lines.push(l) });
  assert.equal(reports.length, 1);
  const r = reports[0]!;
  assert.ok(r.ok, `${r.error} ${lines.join("\n")}`);
  assert.ok(r.duration > 10 && r.duration < 60, `duration ${r.duration}`);
  assert.equal(r.size.width, 1280);
  const dir = path.join(example, config.outDir, "tasks", "pc");
  for (const f of ["video.mp4", "poster.jpg", "captions.vtt", "chapters.vtt", "sheet.png", "timeline.json", "report.json"]) await access(path.join(dir, f));
  assert.ok(r.stills.length >= 5, `${r.stills.length} stills`);
  const chapters = await readFile(path.join(dir, "chapters.vtt"), "utf8");
  for (const title of ["Add a task", "Set the priority", "Inside a frame"]) assert.ok(chapters.includes(title), title);
  const timeline = JSON.parse(await readFile(path.join(dir, "timeline.json"), "utf8")) as { events: { type: string; t: number }[] };
  assert.ok(timeline.events.some((e) => e.type === "drag"));
  // Events are in order and inside the video.
  const ts = timeline.events.map((e) => e.t);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b));
  assert.ok(ts.every((t) => t >= 0 && t <= r.duration + 1));
  // The video was trimmed to start on the app, not on the blank page before it.
  assert.ok(timeline.events[0]!.t < 1, `first event at ${timeline.events[0]!.t}`);
  // The page's own errors would be warnings; the example has none.
  assert.deepEqual(r.warnings.filter((w) => w.startsWith("page error") || w.startsWith("console error")), []);
});
