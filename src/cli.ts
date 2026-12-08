// reelshot command line.

import { copyFile, mkdir, readdir, readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findReelFiles, loadConfig, loadReels } from "./config.js";
import { frame } from "./ffmpeg.js";
import { record, writeIndex } from "./runner.js";

const HELP = `reelshot — scripted demo videos of web apps, with stills an LLM can check

  reelshot init    [--skills-dir .claude/skills] [--force]
                   Write a starter config and reel, and copy the agent skill
                   (Codex: --skills-dir .agents/skills; --force refreshes the skill only)
  reelshot list    [--json]            The reels and the takes recorded so far
  reelshot record  [--only id,id] [--viewport name] [--keep-raw]
                   Record: video.mp4, poster.jpg, captions.vtt, chapters.vtt,
                   stills/*.jpg, sheet.png (all stills with times and captions),
                   timeline.json and report.json per reel and viewport
  reelshot frame   <reel-id> <seconds> [--viewport name] [--out file.png]
                   One frame of a take, to look at closely
  reelshot index   Rebuild the output's index.html

Options: --config <file> (default reelshot.config.ts in the current directory)
`;

const STARTER_CONFIG = `import { defineConfig } from "@keyhole-koro/reelshot";

export default defineConfig({
  // Where the app runs. Or let reelshot start it:
  // start: { command: "npm run dev", url: "http://localhost:5173" },
  baseUrl: "http://localhost:5173",
  // Sign in, seed data, and pass ids to the reels (r.state):
  // async setup({ baseUrl }) { return { storageState: "auth.json", state: {} }; },
});
`;

const STARTER_REEL = `import { defineReel } from "@keyhole-koro/reelshot";

export default defineReel({
  id: "example",
  title: "Example",
  viewports: ["pc"],
  async run(r) {
    await r.goto("/");
    await r.say("This is the home page");
    await r.chapter("A first step");
    // await r.click("text=Sign in");
    // await r.drag(r.page.locator(".card").first(), await r.point(".column:last-child"));
  },
});
`;

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function init(cwd: string, values: { "skills-dir"?: string; force?: boolean }): Promise<void> {
  const config = path.join(cwd, "reelshot.config.ts");
  const reel = path.join(cwd, "reels", "example.reel.ts");
  if (!values.force) {
    if (!(await exists(config))) {
      await writeFile(config, STARTER_CONFIG);
      console.log(`wrote ${path.relative(cwd, config)}`);
    }
    if (!(await exists(reel))) {
      await mkdir(path.dirname(reel), { recursive: true });
      await writeFile(reel, STARTER_REEL);
      console.log(`wrote ${path.relative(cwd, reel)}`);
    }
  }
  // dist/cli.js → ../skills
  const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills");
  const target = path.resolve(cwd, values["skills-dir"] ?? ".claude/skills");
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(target, entry.name);
    await mkdir(dir, { recursive: true });
    for (const file of await readdir(path.join(source, entry.name))) {
      await copyFile(path.join(source, entry.name, file), path.join(dir, file));
      console.log(`skill ${path.relative(cwd, path.join(dir, file))}`);
    }
  }
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      config: { type: "string" },
      only: { type: "string" },
      viewport: { type: "string" },
      "keep-raw": { type: "boolean" },
      json: { type: "boolean" },
      out: { type: "string" },
      "skills-dir": { type: "string" },
      force: { type: "boolean" },
    },
  });
  const cwd = process.cwd();
  switch (command) {
    case "init":
      await init(cwd, values);
      return 0;
    case "list": {
      const config = await loadConfig(cwd, values.config);
      const reels = await loadReels(config);
      const rows = [];
      for (const { file, reel } of reels) {
        for (const v of reel.viewports ?? config.viewports.map((x) => x.name)) {
          let take: unknown = null;
          try {
            take = JSON.parse(await readFile(path.join(config.root, config.outDir, reel.id, v, "report.json"), "utf8"));
          } catch {}
          rows.push({ id: reel.id, title: reel.title, viewport: v, file: path.relative(cwd, file), recorded: take ? { ...(take as object), dir: `${reel.id}/${v}` } : null });
        }
      }
      if (values.json) console.log(JSON.stringify(rows, null, 2));
      else if (!rows.length) console.log(`No reels (patterns: ${config.reels.join(", ")}). Try \`reelshot init\`.`);
      else
        for (const r of rows) {
          const t = r.recorded as { ok: boolean; duration: number; warnings: string[] } | null;
          console.log(`${r.id.padEnd(24)} ${r.viewport.padEnd(8)} ${t ? `${t.ok ? "ok" : "FAILED"} ${t.duration.toFixed(1)}s ${t.warnings.length} warning(s)` : "not recorded"}  ${r.file}`);
        }
      return 0;
    }
    case "record": {
      const config = await loadConfig(cwd, values.config);
      const reports = await record(config, {
        only: values.only?.split(",").map((s) => s.trim()).filter(Boolean),
        viewport: values.viewport,
        keepRaw: values["keep-raw"],
      });
      return reports.every((r) => r.ok) ? 0 : 1;
    }
    case "frame": {
      const [id, seconds] = positionals;
      if (!id || !seconds || !Number.isFinite(Number(seconds))) throw new Error("usage: reelshot frame <reel-id> <seconds> [--viewport name] [--out file.png]");
      const config = await loadConfig(cwd, values.config);
      const viewport = values.viewport ?? config.viewports[0]!.name;
      const video = path.join(config.root, config.outDir, id, viewport, "video.mp4");
      if (!(await exists(video))) throw new Error(`No video at ${path.relative(cwd, video)}: record it first (reelshot record --only ${id}).`);
      const out = path.resolve(cwd, values.out ?? path.join(config.outDir, id, viewport, `frame-${Number(seconds).toFixed(1)}s.png`));
      await frame(video, Number(seconds), out);
      console.log(path.relative(cwd, out));
      return 0;
    }
    case "index": {
      const config = await loadConfig(cwd, values.config);
      console.log(path.relative(cwd, await writeIndex(config)));
      return 0;
    }
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return 0;
    default:
      console.error(`Unknown command "${command}".\n\n${HELP}`);
      return 2;
  }
}

export { findReelFiles };
