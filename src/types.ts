// Public types. A project describes itself in `reelshot.config.ts` (see config.ts) and each
// video in a reel file (`defineReel`, see reel.ts).

import type { BrowserContextOptions, FrameLocator, Locator, Page } from "playwright";

/** A screen size to record at. The video has exactly this size, in CSS pixels. */
export interface Viewport {
  name: string;
  width: number;
  height: number;
  /** Phone emulation: touch, a mobile layout viewport, no mouse arrow in the video (taps show a ring). */
  isMobile?: boolean;
  hasTouch?: boolean;
  deviceScaleFactor?: number;
}

/** What `setup` gives the recording: where the app is and how to be signed in. */
export interface Session {
  /** Base URL that `goto("/path")` resolves against. */
  baseUrl?: string;
  /** A Playwright storage state (path or object), e.g. the cookies of a signed-in user. */
  storageState?: BrowserContextOptions["storageState"];
  /** More options for the browser context (locale, colour scheme, ...). */
  contextOptions?: BrowserContextOptions;
  /** Anything the reels need (ids of pages the setup created, ...): `r.state` in every reel. */
  state?: unknown;
  /** Called once after all reels are recorded. */
  teardown?: () => Promise<void> | void;
}

export interface StartCommand {
  /** Shell command that starts the app, e.g. "npm run dev". It is stopped after recording. */
  command: string;
  /** URL to poll until it answers (any status below 500). */
  url: string;
  cwd?: string;
  /** Milliseconds to wait for `url`. Default 120000. */
  timeout?: number;
}

export interface UserConfig {
  /** Where the app runs, if it is already running. */
  baseUrl?: string;
  /** Start the app before recording and stop it after. */
  start?: StartCommand;
  /** Runs once before recording (after `start`): seed data, sign in, return what reels need. */
  setup?: (ctx: { baseUrl: string | undefined; config: Config }) => Promise<Session | void> | Session | void;
  /** Glob-like patterns of reel files, relative to the config. */
  reels?: string[];
  /** Where videos and stills go. */
  outDir?: string;
  viewports?: Viewport[];
  /** Options for `chromium.launch()`. */
  launch?: Record<string, unknown>;
  /** Video bitrate per viewport name, e.g. { pc: "1600k" }; otherwise from the size. */
  bitrate?: Record<string, string>;
  /** Default milliseconds a caption stays before the next step (per character, then clamped). */
  readingSpeed?: ReadingSpeed;
  /** Warn when nothing on screen changes for this many seconds. Default 6. */
  stillWarning?: number;
}

export interface Config extends Required<Omit<UserConfig, "baseUrl" | "start" | "setup">> {
  baseUrl: string | undefined;
  start: StartCommand | undefined;
  setup: UserConfig["setup"];
  /** Directory of the config file: relative paths resolve from here. */
  root: string;
  configFile: string | undefined;
}

/** How long a caption stays: `perChar` milliseconds a character, at least `min`, at most `max`. */
export interface ReadingSpeed {
  perChar: number;
  min: number;
  max: number;
}

/** Something to point at: a locator (also inside frames), a CSS selector on the page, or a point. */
export type Target = Locator | string | { x: number; y: number };

export interface PointOptions {
  /** Where in the element's box, 0..1 from the left / top. Default 0.5. */
  x?: number;
  y?: number;
  /** Pixels added after that. */
  dx?: number;
  dy?: number;
}

export interface MoveOptions {
  /** Milliseconds the pointer takes to get there. */
  ms?: number;
}

export interface ClickOptions extends PointOptions, MoveOptions {
  /** A name for the timeline (otherwise the selector). */
  label?: string;
}

export interface DragOptions extends MoveOptions {
  /** Milliseconds to hold still before letting go, so the drop target shows. Default 600. */
  hold?: number;
  label?: string;
}

export interface GotoOptions {
  /** When the page counts as open. Default "load". */
  waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit";
  timeout?: number;
}

export interface ChapterOptions {
  /** A stable name for the chapter (timeline.json and report.json), e.g. the id of a screen. */
  id?: string;
  /** Show the title on a card over the page for a moment. Default true. */
  card?: boolean;
}

export interface SayOptions {
  /** Milliseconds to wait after showing it; default from its length (config.readingSpeed). 0: go on at once. */
  wait?: number;
}

/** What a reel's `run` gets: the page, and steps that show up in the video and the timeline. */
export interface Reel {
  /** The page being recorded (any Playwright call works; only the steps below are drawn and timed). */
  readonly page: Page;
  /** The viewport this take is recorded at. */
  readonly viewport: Viewport;
  /** What `setup` returned as `state`, and the reel's own `prepare` result. */
  readonly state: any;
  /** A frame of the page (`r.frame("#frame").locator("a")`), nestable. */
  frame(selector: string): FrameLocator;
  /** A point in a target's box, e.g. the right edge of an area: `r.point(area, { x: 1, dx: -12 })`. */
  point(target: Target, options?: PointOptions): Promise<{ x: number; y: number }>;
  goto(path: string, options?: GotoOptions): Promise<void>;
  /** Shows a caption at the bottom (replacing the last) and waits while it is read. */
  say(text: string, options?: SayOptions): Promise<void>;
  /** Milliseconds `say` waits for this text (from the reading speed). */
  readingTime(text: string): number;
  /** Removes the caption. */
  clear(): Promise<void>;
  /** Starts a chapter: in the chapters file, the timeline and the stills. Shows its title on a card unless `card: false`. */
  chapter(title: string, options?: ChapterOptions): Promise<void>;
  /** Moves the pointer there (drawn), without clicking. */
  move(target: Target, options?: ClickOptions): Promise<void>;
  click(target: Target, options?: ClickOptions): Promise<void>;
  /** Presses at `from`, moves to `to`, holds, lets go. Works across frames: the pointer stays with the page. */
  drag(from: Target, to: Target, options?: DragOptions): Promise<void>;
  /** Taps with a finger (phone viewports): a ring shows where. */
  tap(target: Target, options?: ClickOptions): Promise<void>;
  /** Types into whatever has the focus, a key at a time. */
  type(text: string, options?: { delay?: number }): Promise<void>;
  press(key: string): Promise<void>;
  /** Scrolls an element (smoothly) or the page by `y` pixels. */
  scroll(target: Target | null, y: number): Promise<void>;
  /** Waits for something to show (a selector or locator), without drawing anything. */
  waitFor(target: Locator | string, options?: { timeout?: number; state?: "attached" | "visible" | "hidden" | "detached" }): Promise<void>;
  pause(ms: number): Promise<void>;
  /** Adds a line to the timeline (for the reader of timeline.json, not shown in the video). */
  note(text: string): void;
}

export interface ReelDefinition<S = any> {
  id: string;
  title?: string;
  description?: string;
  /** Viewport names to record at; default every configured viewport. */
  viewports?: string[];
  /** Runs before each take (after the page exists, before recording counts): returns `r.state` for this reel. */
  prepare?: (ctx: { baseUrl: string | undefined; state: unknown; viewport: Viewport }) => Promise<S> | S;
  run: (r: Reel) => Promise<void>;
}

/** One line of timeline.json. Seconds are from the start of the trimmed video. */
export interface TimelineEvent {
  t: number;
  type: "goto" | "say" | "clear" | "chapter" | "move" | "click" | "drag" | "tap" | "type" | "press" | "scroll" | "note" | "error";
  text?: string;
  label?: string;
  x?: number;
  y?: number;
  to?: { x: number; y: number };
  /** A chapter's id, when it was given one. */
  id?: string;
}

export interface Still {
  t: number;
  file: string;
  /** The caption on screen then (if any), and the chapter. */
  caption?: string;
  chapter?: string;
}

export interface TakeReport {
  reel: string;
  title?: string;
  viewport: string;
  /** The script ran to the end and the take has a video. */
  ok: boolean;
  error?: string;
  duration: number;
  size: { width: number; height: number };
  files: { video?: string; poster?: string; captions?: string; chapters?: string; sheet?: string; timeline: string; stills: string[]; raw?: string };
  stills: Still[];
  /** Where each chapter starts, in seconds of the video. */
  chapters: { t: number; title: string; id?: string }[];
  warnings: string[];
}
