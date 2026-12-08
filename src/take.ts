// One take: a new browser context that records video, the overlay, the script, and then what is
// made from the video (MP4, captions, chapters, stills, contact sheet, timeline and warnings).
// `record` calls it for every reel and viewport. Other tools (flowshot) call it with their own
// browser, sign-in and script.

import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserContext, BrowserContextOptions, Page } from "playwright";
import { DEFAULT_READING_SPEED, DEFAULT_STILL_WARNING } from "./config.js";
import { defaultBitrate, duration as videoDuration, encode, frame, freezes } from "./ffmpeg.js";
import { overlay } from "./overlay.js";
import { Recorder } from "./recorder.js";
import { sheetHtml } from "./sheet.js";
import { captionSpans, chapterSpans, contextAt, shift, stillTimes, toVtt } from "./timeline.js";
import type { ReadingSpeed, Reel, Still, TakeReport, TimelineEvent, Viewport } from "./types.js";

export interface TakeOptions {
  /** A launched browser. The take opens its own context in it, and closes it. */
  browser: Browser;
  viewport: Viewport;
  /** The folder for this take's files. It is emptied first. */
  dir: string;
  /** Names the take in report.json and timeline.json. */
  id: string;
  /** Shown on the contact sheet (default: `id`). */
  title?: string;
  /** What `r.goto("/path")` resolves against. */
  baseUrl?: string;
  /** More options for the context (storageState, locale, ...). The viewport, touch and video settings are the take's own. */
  contextOptions?: BrowserContextOptions;
  /** Runs on the new context before its page opens: cookies, routes, init scripts. */
  prepareContext?: (context: BrowserContext) => Promise<void> | void;
  /** Runs once the page exists, before the script. What it returns (if not undefined) is `r.state`. */
  prepare?: (page: Page) => Promise<unknown> | unknown;
  /** `r.state` when `prepare` gives nothing. */
  state?: unknown;
  /** The script. */
  run: (r: Reel) => Promise<void>;
  /** How long a caption stays (default 75 ms a character, at least 1.4 s, at most 4.2 s). */
  readingSpeed?: Partial<ReadingSpeed>;
  /** Warn when nothing on screen changes for this many seconds. Default 6. */
  stillWarning?: number;
  /** Video bitrate for ffmpeg, e.g. "2500k". Default: from the size. */
  bitrate?: string;
  /** Keep the raw WebM in `raw/`. */
  keepRaw?: boolean;
}

/** Records one take into `options.dir` and reports what it made. A failing script still gives a report (`ok: false`). */
export async function recordTake(options: TakeOptions): Promise<TakeReport> {
  const { browser, viewport, dir, id } = options;
  const readingSpeed = { ...DEFAULT_READING_SPEED, ...(options.readingSpeed ?? {}) };
  await rm(dir, { recursive: true, force: true });
  await mkdir(path.join(dir, "stills"), { recursive: true });
  const rawDir = path.join(dir, "raw");
  const warnings: string[] = [];
  const pageErrors: string[] = [];

  const context: BrowserContext = await browser.newContext({
    ...options.contextOptions,
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor ?? 1,
    isMobile: viewport.isMobile ?? false,
    hasTouch: viewport.hasTouch ?? false,
    // The video has the viewport's size in CSS pixels: anything else leaves grey margins.
    recordVideo: { dir: rawDir, size: { width: viewport.width, height: viewport.height } },
  });
  let error: string | undefined;
  let recorder: Recorder | undefined;
  let page: Page | undefined;
  try {
    await context.addInitScript(overlay, { touch: !!viewport.hasTouch });
    await options.prepareContext?.(context);
    page = await context.newPage();
    // The overlay tells the recorder where plain Playwright clicks moved the pointer, so it does not
    // jump back to an old place on the next page or at the next r.click.
    await page.exposeBinding("__reelshotPointer", (_source, x: number, y: number) => recorder?.follow(x, y));
    const startedAt = Date.now();
    page.on("pageerror", (e) => pageErrors.push(`page error: ${e.message.split("\n")[0]}`));
    page.on("console", (m) => {
      if (m.type() === "error") pageErrors.push(`console error: ${m.text().split("\n")[0]!.slice(0, 200)}`);
    });
    const prepared = options.prepare ? await options.prepare(page) : undefined;
    recorder = new Recorder(page, viewport, prepared ?? options.state, readingSpeed, options.baseUrl, startedAt);
    // `prepare` may already have opened the app (signed in through a form, say): the video starts
    // with the script, and what `prepare` did is cut off.
    if (page.url() !== "about:blank") recorder.firstShown = (Date.now() - startedAt) / 1000;
    await options.run(recorder);
    await page.waitForTimeout(500);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const video = page?.video();
  await context.close();
  const raw = video ? await video.path().catch(() => undefined) : undefined;
  const events: TimelineEvent[] = recorder?.events ?? [];

  // The video starts when the app first shows, not on the blank page before it.
  const trim = Math.max(0, (recorder?.firstShown ?? 0) - 0.15);
  const timeline = shift(events, trim);
  const report: TakeReport = {
    reel: id,
    title: options.title,
    viewport: viewport.name,
    ok: !error,
    error,
    duration: 0,
    size: { width: viewport.width, height: viewport.height },
    files: { timeline: "timeline.json", stills: [] },
    stills: [],
    chapters: [],
    warnings,
  };
  if (!raw) {
    report.ok = false;
    report.error ??= "No video was recorded.";
    warnings.push("No video was recorded.");
    if (error) warnings.unshift(`The take stopped: ${error}`);
    await writeFile(path.join(dir, "timeline.json"), JSON.stringify({ reel: id, viewport: viewport.name, events: timeline }, null, 2));
    await writeFile(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
    return report;
  }

  let encodeError: string | undefined;
  try {
    await encode(raw, path.join(dir, "video.mp4"), { trim, bitrate: options.bitrate ?? defaultBitrate(viewport.width, viewport.height) });
    report.files.video = "video.mp4";
  } catch (e) {
    encodeError = e instanceof Error ? e.message : String(e);
    warnings.push(encodeError);
  }
  // A take is ok when its script ran to the end and it has a video.
  report.ok = !error && Boolean(report.files.video);
  if (!error && !report.files.video) report.error = encodeError ?? "No video was made.";

  if (report.files.video) {
    const file = path.join(dir, "video.mp4");
    const length = await videoDuration(file);
    report.duration = Math.round(length * 100) / 100;
    const captions = captionSpans(timeline, length);
    const chapters = chapterSpans(timeline, length);
    // Every chapter keeps a time: the browser may start the video a little late (more on a cold
    // or slow machine), so the timeline can run past the end; such a chapter starts at the end.
    report.chapters = timeline
      .filter((e) => e.type === "chapter" && e.text)
      .map((e) => ({ t: Math.round(Math.min(e.t, Math.max(0, length - 0.1)) * 100) / 100, title: e.text!, ...(e.id ? { id: e.id } : {}) }));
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
    for (const f of await freezes(file, options.stillWarning ?? DEFAULT_STILL_WARNING)) {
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

  await writeFile(path.join(dir, "timeline.json"), JSON.stringify({ reel: id, viewport: viewport.name, duration: report.duration, trimmedSeconds: trim, events: timeline, stills: report.stills }, null, 2));

  if (report.stills.length) {
    await writeFile(path.join(dir, "sheet.html"), sheetHtml({ title: options.title ?? id, viewport: viewport.name, width: viewport.width, height: viewport.height, duration: report.duration, stills: report.stills, warnings }));
    const sheetPage = await browser.newPage({ viewport: { width: 800, height: 600 } });
    try {
      await sheetPage.goto(pathToFileURL(path.join(dir, "sheet.html")).href, { waitUntil: "load" });
      await sheetPage.screenshot({ path: path.join(dir, "sheet.png"), fullPage: true });
      report.files.sheet = "sheet.png";
    } finally {
      await sheetPage.close();
    }
  }
  // Without an MP4, the raw WebM is all there is: keep it.
  if (options.keepRaw || !report.files.video) report.files.raw = path.relative(dir, raw).split(path.sep).join("/");
  else await rm(rawDir, { recursive: true, force: true });
  await writeFile(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
  return report;
}
