// Recording: start the app (if asked), run `setup`, then for each reel and viewport record a take
// and turn it into an MP4, captions, chapters, stills, a contact sheet, a timeline and warnings.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserContext, BrowserType } from "playwright";
import { loadReels } from "./config.js";
import { defaultBitrate, duration as videoDuration, encode, frame, freezes, h264Encoder } from "./ffmpeg.js";
import { overlay } from "./overlay.js";
import { Recorder } from "./recorder.js";
import { sheetHtml } from "./sheet.js";
import { captionSpans, chapterSpans, contextAt, shift, stillTimes, toVtt } from "./timeline.js";
import type { Config, ReelDefinition, Session, Still, TakeReport, TimelineEvent, Viewport } from "./types.js";
import { viewerHtml } from "./viewer.js";

export interface RecordOptions {
  only?: string[];
  viewport?: string;
  keepRaw?: boolean;
  log?: (line: string) => void;
}

/** Playwright from the project (its browsers), else the one next to reelshot. */
async function loadChromium(root: string): Promise<BrowserType> {
  try {
    const req = createRequire(path.join(root, "package.json"));
    return (req("playwright") as typeof import("playwright")).chromium;
  } catch {
    return (await import("playwright")).chromium;
  }
}

async function waitForUrl(url: string, timeout: number, child: ChildProcess): Promise<void> {
  const until = Date.now() + timeout;
  let exited: number | null = null;
  child.once("exit", (code) => (exited = code ?? -1));
  for (;;) {
    if (exited !== null) throw new Error(`The start command exited (code ${exited}) before ${url} answered.`);
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status < 500) return;
    } catch {}
    if (Date.now() > until) throw new Error(`${url} did not answer within ${Math.round(timeout / 1000)}s after the start command.`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

function stopGroup(child: ChildProcess | undefined): Promise<void> {
  if (!child?.pid || child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const kill = (signal: NodeJS.Signals) => {
      try {
        process.kill(-child.pid!, signal);
      } catch {}
    };
    child.once("exit", () => done());
    kill("SIGTERM");
    setTimeout(() => {
      kill("SIGKILL");
      done();
    }, 3000).unref();
  });
}

function bitrateFor(config: Config, v: Viewport): string {
  return config.bitrate[v.name] ?? defaultBitrate(v.width, v.height);
}

async function takeOne(
  browser: Browser,
  config: Config,
  session: Session,
  baseUrl: string | undefined,
  reel: ReelDefinition,
  viewport: Viewport,
  keepRaw: boolean,
): Promise<TakeReport & { dir: string; chapters: { t: number; title: string }[] }> {
  const relDir = path.join(reel.id, viewport.name);
  const dir = path.join(config.root, config.outDir, relDir);
  await rm(dir, { recursive: true, force: true });
  await mkdir(path.join(dir, "stills"), { recursive: true });
  const rawDir = path.join(dir, "raw");
  const warnings: string[] = [];
  const pageErrors: string[] = [];

  const context: BrowserContext = await browser.newContext({
    ...session.contextOptions,
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor ?? 1,
    isMobile: viewport.isMobile ?? false,
    hasTouch: viewport.hasTouch ?? false,
    storageState: session.storageState,
    // The video has the viewport's size in CSS pixels: anything else leaves grey margins.
    recordVideo: { dir: rawDir, size: { width: viewport.width, height: viewport.height } },
  });
  await context.addInitScript(overlay, { touch: !!viewport.hasTouch });
  const page = await context.newPage();
  const startedAt = Date.now();
  page.on("pageerror", (e) => pageErrors.push(`page error: ${e.message.split("\n")[0]}`));
  page.on("console", (m) => {
    if (m.type() === "error") pageErrors.push(`console error: ${m.text().split("\n")[0]!.slice(0, 200)}`);
  });

  let error: string | undefined;
  let recorder: Recorder | undefined;
  try {
    const prepared = reel.prepare ? await reel.prepare({ baseUrl, state: session.state, viewport }) : undefined;
    recorder = new Recorder(page, viewport, prepared ?? session.state, config, baseUrl, startedAt);
    await reel.run(recorder);
    await page.waitForTimeout(500);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const video = page.video();
  await context.close();
  const raw = video ? await video.path() : undefined;
  const events: TimelineEvent[] = recorder?.events ?? [];

  // The video starts when the app first shows, not on the blank page before it.
  const trim = Math.max(0, (recorder?.firstShown ?? 0) - 0.15);
  const timeline = shift(events, trim);
  const report: TakeReport & { dir: string; chapters: { t: number; title: string }[] } = {
    reel: reel.id,
    title: reel.title,
    viewport: viewport.name,
    ok: !error,
    error,
    duration: 0,
    size: { width: viewport.width, height: viewport.height },
    files: { timeline: "timeline.json", stills: [] },
    stills: [],
    warnings,
    dir: relDir.split(path.sep).join("/"),
    chapters: [],
  };
  if (!raw) {
    warnings.push("No video was recorded.");
    await writeFile(path.join(dir, "timeline.json"), JSON.stringify({ reel: reel.id, viewport: viewport.name, events: timeline }, null, 2));
    await writeFile(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
    return report;
  }

  try {
    await encode(raw, path.join(dir, "video.mp4"), { trim, bitrate: bitrateFor(config, viewport) });
    report.files.video = "video.mp4";
  } catch (e) {
    warnings.push(e instanceof Error ? e.message : String(e));
  }

  if (report.files.video) {
    const file = path.join(dir, "video.mp4");
    const length = await videoDuration(file);
    report.duration = Math.round(length * 100) / 100;
    const captions = captionSpans(timeline, length);
    const chapters = chapterSpans(timeline, length);
    report.chapters = chapters.map((c) => ({ t: Math.round(c.start * 100) / 100, title: c.text }));
    if (captions.length) {
      await writeFile(path.join(dir, "captions.vtt"), toVtt(captions));
      report.files.captions = "captions.vtt";
    }
    if (chapters.length) {
      await writeFile(path.join(dir, "chapters.vtt"), toVtt(chapters));
      report.files.chapters = "chapters.vtt";
    }
    const stills: Still[] = [];
    const times = stillTimes(timeline, length);
    for (const [i, t] of times.entries()) {
      const name = `stills/${String(i + 1).padStart(2, "0")}-${t.toFixed(1)}s.jpg`;
      await frame(file, t, path.join(dir, name));
      stills.push({ t, file: name, ...contextAt(timeline, t) });
    }
    report.stills = stills;
    report.files.stills = stills.map((s) => s.file);
    const posterAt = timeline.find((e) => e.type === "say")?.t ?? length / 3;
    await frame(file, Math.min(length - 0.1, posterAt + 1), path.join(dir, "poster.jpg"));
    report.files.poster = "poster.jpg";

    // What an author would want to know before showing it to anyone.
    for (const f of await freezes(file, config.stillWarning)) {
      const end = Number.isFinite(f.end) ? f.end.toFixed(1) : "the end";
      warnings.push(`Nothing on screen changed from ${f.start.toFixed(1)}s to ${end}s: a step may be waiting for something, or a pause is long.`);
    }
    if (!captions.length) warnings.push("No captions: add r.say(...) so viewers know what they are watching.");
    const limit = viewport.width <= 520 ? 40 : 70;
    for (const c of captions) if ([...c.text].length > limit) warnings.push(`Caption longer than ${limit} characters (wraps or gets cut): "${c.text.slice(0, 30)}…"`);
    if (length < 3) warnings.push(`The video is only ${length.toFixed(1)}s long.`);
  }
  for (const e of [...new Set(pageErrors)].slice(0, 10)) warnings.push(e);
  if (error) warnings.unshift(`The take stopped: ${error}`);

  await writeFile(path.join(dir, "timeline.json"), JSON.stringify({ reel: reel.id, viewport: viewport.name, duration: report.duration, trimmedSeconds: trim, events: timeline, stills: report.stills }, null, 2));

  if (report.stills.length) {
    await writeFile(path.join(dir, "sheet.html"), sheetHtml({ title: reel.title ?? reel.id, viewport: viewport.name, width: viewport.width, height: viewport.height, duration: report.duration, stills: report.stills, warnings }));
    const sheetPage = await browser.newPage({ viewport: { width: 800, height: 600 } });
    try {
      await sheetPage.goto(pathToFileURL(path.join(dir, "sheet.html")).href, { waitUntil: "load" });
      await sheetPage.screenshot({ path: path.join(dir, "sheet.png"), fullPage: true });
      report.files.sheet = "sheet.png";
    } finally {
      await sheetPage.close();
    }
  }
  if (!keepRaw) await rm(rawDir, { recursive: true, force: true });
  await writeFile(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
  return report;
}

/** Rebuilds index.html from the reports on disk, so takes recorded separately all show. */
export async function writeIndex(config: Config): Promise<string> {
  const out = path.join(config.root, config.outDir);
  const takes: (TakeReport & { dir: string })[] = [];
  const chapters: Record<string, { t: number; title: string }[]> = {};
  let reels: string[] = [];
  try {
    reels = (await readdir(out, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {}
  for (const reel of reels) {
    for (const v of config.viewports) {
      try {
        const report = JSON.parse(await readFile(path.join(out, reel, v.name, "report.json"), "utf8")) as TakeReport & { dir: string; chapters?: { t: number; title: string }[] };
        takes.push(report);
        chapters[`${report.reel}/${report.viewport}`] = report.chapters ?? [];
      } catch {}
    }
  }
  const file = path.join(out, "index.html");
  await mkdir(out, { recursive: true });
  await writeFile(file, viewerHtml(takes, chapters));
  return file;
}

export async function record(config: Config, options: RecordOptions = {}): Promise<TakeReport[]> {
  const log = options.log ?? ((line: string) => console.log(line));
  const all = await loadReels(config);
  const reels = options.only?.length ? all.filter(({ reel }) => options.only!.includes(reel.id)) : all;
  if (options.only?.length) {
    const missing = options.only.filter((id) => !all.some(({ reel }) => reel.id === id));
    if (missing.length) throw new Error(`No reel with id ${missing.join(", ")}. Known: ${all.map(({ reel }) => reel.id).join(", ") || "(none)"}.`);
  }
  if (!reels.length) throw new Error(`No reels found (looked for ${config.reels.join(", ")} from ${config.root}). Run \`npx reelshot init\` for an example.`);
  if (!(await h264Encoder())) log("warning: ffmpeg has no H.264 encoder; the takes will stop at the WebM.");

  let child: ChildProcess | undefined;
  let session: Session = {};
  let browser: Browser | undefined;
  const reports: TakeReport[] = [];
  try {
    if (config.start) {
      log(`starting: ${config.start.command}`);
      child = spawn(config.start.command, { shell: true, cwd: path.resolve(config.root, config.start.cwd ?? "."), stdio: "ignore", detached: true });
      await waitForUrl(config.start.url, config.start.timeout ?? 120_000, child);
    }
    session = (await config.setup?.({ baseUrl: config.baseUrl, config })) ?? {};
    const baseUrl = session.baseUrl ?? config.baseUrl;
    const chromium = await loadChromium(config.root);
    browser = await chromium.launch(config.launch);
    for (const { reel } of reels) {
      const names = reel.viewports ?? config.viewports.map((v) => v.name);
      for (const name of names) {
        if (options.viewport && options.viewport !== name) continue;
        const viewport = config.viewports.find((v) => v.name === name);
        if (!viewport) throw new Error(`Reel ${reel.id} asks for viewport "${name}", which the config does not have (${config.viewports.map((v) => v.name).join(", ")}).`);
        log(`recording ${reel.id} (${name})…`);
        const report = await takeOne(browser, config, session, baseUrl, reel, viewport, options.keepRaw ?? false);
        reports.push(report);
        const where = path.join(config.outDir, report.dir);
        log(`${report.ok ? "OK  " : "FAIL"} ${reel.id} (${name}) ${report.duration.toFixed(1)}s → ${where}/${report.files.video ?? "(no video)"}`);
        if (report.files.sheet) log(`     contact sheet: ${where}/${report.files.sheet} (${report.stills.length} stills)`);
        for (const w of report.warnings) log(`     ! ${w}`);
      }
    }
  } finally {
    await browser?.close().catch(() => {});
    await session.teardown?.();
    await stopGroup(child);
  }
  const index = await writeIndex(config);
  log(`index: ${path.relative(process.cwd(), index) || index}`);
  return reports;
}
