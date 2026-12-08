// Configuration loading and defaults.
//
// A project describes itself in `reelshot.config.ts` (default export, every field optional).
// Reel files are found by `reels` patterns: a directory and a file name with `*` wildcards.

import { access, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Config, ReelDefinition, UserConfig, Viewport } from "./types.js";

export const DEFAULT_VIEWPORTS: Viewport[] = [
  { name: "pc", width: 1280, height: 800, deviceScaleFactor: 1 },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
];

export const DEFAULT_READING_SPEED = { perChar: 75, min: 1400, max: 4200 };
export const DEFAULT_STILL_WARNING = 6;

const DEFAULTS = {
  reels: ["reels/*.reel.ts", "reels/*.reel.mts", "reels/*.reel.mjs", "reels/*.reel.js"],
  outDir: "reels-out",
  viewports: DEFAULT_VIEWPORTS,
  launch: {},
  bitrate: {},
  readingSpeed: DEFAULT_READING_SPEED,
  stillWarning: DEFAULT_STILL_WARNING,
};

const CONFIG_CANDIDATES = ["reelshot.config.ts", "reelshot.config.mts", "reelshot.config.mjs", "reelshot.config.js"];

/** Identity helper for a typed config file: `export default defineConfig({...})`. */
export function defineConfig(config: UserConfig): UserConfig {
  return config;
}

/** Identity helper for a typed reel file: `export default defineReel({...})`. */
export function defineReel<S = any>(reel: ReelDefinition<S>): ReelDefinition<S> {
  return reel;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export async function findConfigFile(cwd: string, explicit?: string): Promise<string | undefined> {
  if (explicit) {
    const file = path.resolve(cwd, explicit);
    if (!(await exists(file))) throw new Error(`No config at ${file}.`);
    return file;
  }
  for (const name of CONFIG_CANDIDATES) {
    const file = path.join(cwd, name);
    if (await exists(file)) return file;
  }
  return undefined;
}

/** Fills in the defaults; `root` is where relative paths start. */
export function resolveConfig(user: UserConfig, root: string, configFile?: string): Config {
  const viewports = user.viewports ?? DEFAULTS.viewports;
  const names = new Set<string>();
  for (const v of viewports) {
    if (!v.name || !/^[a-z0-9-]+$/.test(v.name)) throw new Error(`viewport name "${v.name}" must be lowercase letters, digits or "-".`);
    if (names.has(v.name)) throw new Error(`viewport "${v.name}" is listed twice.`);
    if (!(v.width > 0 && v.height > 0)) throw new Error(`viewport "${v.name}" needs a width and a height.`);
    names.add(v.name);
  }
  return {
    baseUrl: user.baseUrl,
    start: user.start,
    setup: user.setup,
    reels: user.reels ?? DEFAULTS.reels,
    outDir: user.outDir ?? DEFAULTS.outDir,
    viewports,
    launch: user.launch ?? DEFAULTS.launch,
    bitrate: user.bitrate ?? DEFAULTS.bitrate,
    readingSpeed: { ...DEFAULTS.readingSpeed, ...(user.readingSpeed ?? {}) },
    stillWarning: user.stillWarning ?? DEFAULTS.stillWarning,
    root,
    configFile,
  };
}

export async function loadConfig(cwd: string, explicit?: string): Promise<Config> {
  const file = await findConfigFile(cwd, explicit);
  if (!file) return resolveConfig({}, cwd);
  const mod = (await import(pathToFileURL(file).href)) as { default?: UserConfig };
  return resolveConfig(mod.default ?? {}, path.dirname(file), file);
}

/** `*` matches any run of characters except "/". */
function wildcard(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]");
  return new RegExp(`^${escaped}$`);
}

/** The reel files the patterns name, sorted, each once. A pattern's directory has no wildcards. */
export async function findReelFiles(config: Config): Promise<string[]> {
  const found = new Set<string>();
  for (const pattern of config.reels) {
    const dir = path.resolve(config.root, path.dirname(pattern));
    const name = wildcard(path.basename(pattern));
    let entries: string[] = [];
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }
    for (const entry of entries) if (name.test(entry)) found.add(path.join(dir, entry));
  }
  return [...found].sort();
}

export async function loadReels(config: Config): Promise<{ file: string; reel: ReelDefinition }[]> {
  const out: { file: string; reel: ReelDefinition }[] = [];
  const ids = new Map<string, string>();
  for (const file of await findReelFiles(config)) {
    const mod = (await import(pathToFileURL(file).href)) as { default?: ReelDefinition };
    const reel = mod.default;
    if (!reel || typeof reel.run !== "function" || typeof reel.id !== "string") {
      throw new Error(`${file} must export default defineReel({ id, run }).`);
    }
    if (!/^[a-z0-9][a-z0-9-]*$/.test(reel.id)) throw new Error(`${file}: id "${reel.id}" must be lowercase letters, digits and "-".`);
    const other = ids.get(reel.id);
    if (other) throw new Error(`Reel id "${reel.id}" is used by both ${other} and ${file}.`);
    ids.set(reel.id, file);
    out.push({ file, reel });
  }
  return out;
}
