// The `r` a reel gets: Playwright steps that also draw the pointer and captions, and write the
// timeline. Coordinates are the page's, so a step can start in one frame and end in another.

import type { FrameLocator, Locator, Page } from "playwright";
import type { ChapterOptions, ClickOptions, DragOptions, GotoOptions, PointOptions, ReadingSpeed, Reel, SayOptions, Target, TimelineEvent, Viewport } from "./types.js";

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

function isPoint(target: unknown): target is { x: number; y: number } {
  return typeof target === "object" && target !== null && typeof (target as { x?: unknown }).x === "number" && typeof (target as { y?: unknown }).y === "number" && !("boundingBox" in target);
}

/** A short name for the timeline. */
export function describe(target: Target): string {
  if (typeof target === "string") return target;
  if (isPoint(target)) return `(${Math.round(target.x)}, ${Math.round(target.y)})`;
  const text = String(target);
  return text.startsWith("Locator@") ? text.slice("Locator@".length) : text;
}

export class Recorder implements Reel {
  readonly events: TimelineEvent[] = [];
  /** Seconds (from the start of the recording) when the app first showed: the video starts there. */
  firstShown: number | null = null;
  private cursor: { x: number; y: number };
  private caption = "";

  constructor(
    readonly page: Page,
    readonly viewport: Viewport,
    readonly state: any,
    private readonly readingSpeed: ReadingSpeed,
    private readonly baseUrl: string | undefined,
    private readonly startedAt: number,
  ) {
    this.cursor = { x: Math.round(viewport.width * 0.62), y: Math.round(viewport.height * 0.55) };
    // A new document has a new overlay: put the pointer and the caption back.
    page.on("domcontentloaded", () => void this.redraw());
    // A script may open the app without `goto` (a plain `page.goto`): the video still starts there.
    page.on("load", () => {
      if (this.firstShown === null && page.url() !== "about:blank") this.firstShown = this.now();
    });
  }

  private now(): number {
    return (Date.now() - this.startedAt) / 1000;
  }

  private log(event: Omit<TimelineEvent, "t">): void {
    this.events.push({ t: Math.round(this.now() * 1000) / 1000, ...event });
  }

  /**
   * Runs `fn` in the top document. Playwright evaluates it outside the page's CSP, so this works
   * on pages that forbid eval; `fn` gets only `arg`.
   */
  private async draw<A>(fn: (arg: A) => void, arg: A): Promise<void> {
    try {
      await this.page.evaluate(fn as (arg: unknown) => void, arg as unknown);
    } catch {
      // The page was navigating: the next document draws again (redraw).
    }
  }

  private async drawPointer(x: number, y: number): Promise<void> {
    await this.draw((p: { x: number; y: number }) => (window as any).__reelshot?.move(p.x, p.y), { x, y });
  }

  private async ring(on: boolean): Promise<void> {
    await this.draw((v: boolean) => (window as any).__reelshot?.press(v), on);
  }

  private async redraw(): Promise<void> {
    await this.drawPointer(this.cursor.x, this.cursor.y);
    await this.draw((text: string) => (window as any).__reelshot?.say(text), this.caption);
  }

  private async step<T>(name: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      const message = e instanceof Error ? e.message.split("\n")[0] : String(e);
      this.log({ type: "error", text: `${name}: ${message}` });
      throw new Error(`Step "${name}" failed: ${message}`, { cause: e });
    }
  }

  /** Where the real pointer is now (the overlay reports plain Playwright clicks and moves). */
  follow(x: number, y: number): void {
    if (Number.isFinite(x) && Number.isFinite(y)) this.cursor = { x, y };
  }

  frame(selector: string): FrameLocator {
    return this.page.frameLocator(selector);
  }

  private async box(target: Target): Promise<{ x: number; y: number; width: number; height: number }> {
    if (isPoint(target)) return { x: target.x, y: target.y, width: 0, height: 0 };
    const locator = (typeof target === "string" ? this.page.locator(target) : target).first();
    await locator.waitFor({ state: "visible", timeout: 30_000 });
    const box = await locator.boundingBox();
    if (!box) throw new Error(`${describe(target)} has no box on screen (hidden, or in a frame that is not shown).`);
    return box;
  }

  async point(target: Target, options: PointOptions = {}): Promise<{ x: number; y: number }> {
    const b = await this.box(target);
    const x = b.width ? b.x + b.width * (options.x ?? 0.5) : b.x;
    const y = b.height ? b.y + b.height * (options.y ?? 0.5) : b.y;
    return { x: Math.round(x + (options.dx ?? 0)), y: Math.round(y + (options.dy ?? 0)) };
  }

  private async glide(to: { x: number; y: number }, ms = 650): Promise<void> {
    const steps = Math.max(6, Math.round(ms / 18));
    const from = { ...this.cursor };
    for (let i = 1; i <= steps; i++) {
      const k = ease(i / steps);
      const x = from.x + (to.x - from.x) * k;
      const y = from.y + (to.y - from.y) * k;
      await this.page.mouse.move(x, y);
      await this.drawPointer(x, y);
    }
    this.cursor = { ...to };
  }

  async goto(path: string, options: GotoOptions = {}): Promise<void> {
    await this.step(`goto ${path}`, async () => {
      const url = this.baseUrl ? new URL(path, this.baseUrl).href : path;
      await this.page.goto(url, { waitUntil: options.waitUntil ?? "load", ...(options.timeout !== undefined ? { timeout: options.timeout } : {}) });
      await this.redraw();
      if (this.firstShown === null) this.firstShown = this.now();
      this.log({ type: "goto", label: path });
    });
  }

  async say(text: string, options: SayOptions = {}): Promise<void> {
    this.caption = text;
    await this.draw((t: string) => (window as any).__reelshot?.say(t), text);
    this.log({ type: "say", text });
    const wait = options.wait ?? this.readingTime(text);
    if (wait > 0) await this.page.waitForTimeout(wait);
  }

  readingTime(text: string): number {
    const { perChar, min, max } = this.readingSpeed;
    return Math.min(max, Math.max(min, [...text].length * perChar));
  }

  async clear(): Promise<void> {
    this.caption = "";
    await this.draw((t: string) => (window as any).__reelshot?.say(t), "");
    this.log({ type: "clear" });
  }

  async chapter(title: string, options: ChapterOptions = {}): Promise<void> {
    this.log({ type: "chapter", text: title, ...(options.id ? { id: options.id } : {}) });
    if (options.card === false) return;
    await this.draw((t: string) => (window as any).__reelshot?.card(t), title);
    await this.page.waitForTimeout(1300);
    await this.draw((t: string) => (window as any).__reelshot?.card(t), "");
    await this.page.waitForTimeout(300);
  }

  async move(target: Target, options: ClickOptions = {}): Promise<void> {
    await this.step(`move ${options.label ?? describe(target)}`, async () => {
      const p = await this.point(target, options);
      await this.glide(p, options.ms);
      this.log({ type: "move", label: options.label ?? describe(target), x: p.x, y: p.y });
    });
  }

  async click(target: Target, options: ClickOptions = {}): Promise<void> {
    await this.step(`click ${options.label ?? describe(target)}`, async () => {
      const p = await this.point(target, options);
      await this.glide(p, options.ms);
      this.log({ type: "click", label: options.label ?? describe(target), x: p.x, y: p.y });
      await this.ring(true);
      await this.page.mouse.down();
      await this.page.waitForTimeout(120);
      await this.page.mouse.up();
      await this.page.waitForTimeout(160);
      await this.ring(false);
    });
  }

  async drag(from: Target, to: Target, options: DragOptions = {}): Promise<void> {
    const label = options.label ?? `${describe(from)} → ${describe(to)}`;
    await this.step(`drag ${label}`, async () => {
      const a = await this.point(from);
      const b = await this.point(to);
      await this.glide(a);
      await this.ring(true);
      await this.page.mouse.down();
      await this.page.waitForTimeout(150);
      // A few pixels first: most drags start only after the pointer has moved a little.
      await this.glide({ x: a.x + Math.sign(b.x - a.x || 1) * 12, y: a.y + Math.sign(b.y - a.y || 1) * 6 }, 120);
      await this.glide(b, options.ms ?? 1000);
      this.log({ type: "drag", label, x: a.x, y: a.y, to: b });
      await this.page.waitForTimeout(options.hold ?? 600);
      await this.page.mouse.up();
      await this.ring(false);
      await this.page.waitForTimeout(250);
    });
  }

  async tap(target: Target, options: ClickOptions = {}): Promise<void> {
    await this.step(`tap ${options.label ?? describe(target)}`, async () => {
      const p = await this.point(target, options);
      this.cursor = p;
      await this.drawPointer(p.x, p.y);
      await this.ring(true);
      this.log({ type: "tap", label: options.label ?? describe(target), x: p.x, y: p.y });
      await this.page.waitForTimeout(220);
      if (this.viewport.hasTouch) await this.page.touchscreen.tap(p.x, p.y);
      else await this.page.mouse.click(p.x, p.y);
      await this.page.waitForTimeout(200);
      await this.ring(false);
    });
  }

  async type(text: string, options: { delay?: number } = {}): Promise<void> {
    await this.step(`type ${text}`, async () => {
      this.log({ type: "type", text });
      await this.page.keyboard.type(text, { delay: options.delay ?? 110 });
    });
  }

  async press(key: string): Promise<void> {
    await this.step(`press ${key}`, async () => {
      this.log({ type: "press", label: key });
      await this.page.keyboard.press(key);
    });
  }

  async scroll(target: Target | null, y: number): Promise<void> {
    await this.step(`scroll ${target ? describe(target) : "page"} ${y}`, async () => {
      this.log({ type: "scroll", label: target ? describe(target) : "page", y });
      if (target && !isPoint(target)) {
        const locator = (typeof target === "string" ? this.page.locator(target) : target).first();
        await locator.evaluate((el, dy) => el.scrollBy({ top: dy, behavior: "smooth" }), y);
        await this.page.waitForTimeout(900);
        return;
      }
      if (isPoint(target)) await this.glide(target, 300);
      const steps = 12;
      for (let i = 0; i < steps; i++) {
        await this.page.mouse.wheel(0, y / steps);
        await this.page.waitForTimeout(40);
      }
      await this.page.waitForTimeout(400);
    });
  }

  async waitFor(target: Locator | string, options: { timeout?: number; state?: "attached" | "visible" | "hidden" | "detached" } = {}): Promise<void> {
    await this.step(`wait for ${describe(target)}`, async () => {
      const locator = (typeof target === "string" ? this.page.locator(target) : target).first();
      await locator.waitFor({ state: options.state ?? "visible", timeout: options.timeout ?? 30_000 });
    });
  }

  async pause(ms: number): Promise<void> {
    await this.page.waitForTimeout(ms);
  }

  note(text: string): void {
    this.log({ type: "note", text });
  }
}
