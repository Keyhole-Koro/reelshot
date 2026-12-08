// Recording: start the app (if asked), run `setup`, then for each reel and viewport record a take
// and turn it into an MP4, captions, chapters, stills, a contact sheet, a timeline and warnings.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { Browser, BrowserType } from "playwright";
import { loadReels } from "./config.js";
import { h264Encoder } from "./ffmpeg.js";
import { recordTake } from "./take.js";
import type { Config, ReelDefinition, Session, TakeReport, Viewport } from "./types.js";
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

/** One reel at one viewport, signed in as the config's setup said. */
function takeOne(browser: Browser, config: Config, session: Session, baseUrl: string | undefined, reel: ReelDefinition, viewport: Viewport, keepRaw: boolean): Promise<TakeReport> {
  return recordTake({
    browser,
    viewport,
    dir: path.join(config.root, config.outDir, reel.id, viewport.name),
    id: reel.id,
    title: reel.title,
    baseUrl,
    contextOptions: { ...session.contextOptions, ...(session.storageState !== undefined ? { storageState: session.storageState } : {}) },
    state: session.state,
    prepare: reel.prepare ? () => reel.prepare!({ baseUrl, state: session.state, viewport }) : undefined,
    run: reel.run,
    readingSpeed: config.readingSpeed,
    stillWarning: config.stillWarning,
    bitrate: config.bitrate[viewport.name],
    keepRaw,
  });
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
        const report = JSON.parse(await readFile(path.join(out, reel, v.name, "report.json"), "utf8")) as TakeReport;
        takes.push({ ...report, dir: `${reel}/${v.name}` });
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
        const where = path.join(config.outDir, reel.id, name);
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
