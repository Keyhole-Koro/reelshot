// What happened when: captions and chapters as WebVTT, and which moments to keep as stills.
// No browser and no ffmpeg here, so the tests can run it.

import type { TimelineEvent } from "./types.js";

/** 75.25 → "00:01:15.250" */
export function vttTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rest = ms % 1000;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(h)}:${two(m)}:${two(s)}.${String(rest).padStart(3, "0")}`;
}

/** "1:15" for people reading a list. */
export function clockTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function cueText(text: string): string {
  // "-->" would end the cue's timing line; a blank line would end the cue.
  return text.replace(/-->/g, "→").replace(/\n\s*\n/g, "\n");
}

interface Span {
  start: number;
  end: number;
  text: string;
}

/** Each caption lasts until the next caption, a clear, or the end. */
export function captionSpans(events: TimelineEvent[], duration: number): Span[] {
  const spans: Span[] = [];
  let open: { start: number; text: string } | null = null;
  for (const e of events) {
    if (e.type !== "say" && e.type !== "clear") continue;
    if (open) spans.push({ start: open.start, end: Math.min(e.t, duration), text: open.text });
    open = e.type === "say" && e.text ? { start: e.t, text: e.text } : null;
  }
  if (open) spans.push({ start: open.start, end: duration, text: open.text });
  return spans.filter((s) => s.end - s.start > 0.05 && s.start < duration);
}

/** Each chapter lasts until the next one or the end. */
export function chapterSpans(events: TimelineEvent[], duration: number): Span[] {
  const chapters = events.filter((e) => e.type === "chapter" && e.text);
  return chapters
    .map((e, i) => ({ start: e.t, end: Math.min(chapters[i + 1]?.t ?? duration, duration), text: e.text! }))
    .filter((s) => s.end - s.start > 0.05 && s.start < duration);
}

export function toVtt(spans: Span[]): string {
  const cues = spans.map((s, i) => `${i + 1}\n${vttTime(s.start)} --> ${vttTime(s.end)}\n${cueText(s.text)}\n`);
  return `WEBVTT\n\n${cues.join("\n")}`;
}

/** The caption and chapter showing at `t`. */
export function contextAt(events: TimelineEvent[], t: number): { caption?: string; chapter?: string } {
  let caption: string | undefined;
  let chapter: string | undefined;
  for (const e of events) {
    if (e.t > t) break;
    if (e.type === "say") caption = e.text;
    if (e.type === "clear") caption = undefined;
    if (e.type === "chapter") chapter = e.text;
  }
  return { caption, chapter };
}

/**
 * Moments worth a still: shortly after every caption and chapter (once the caption has faded
 * in and the step it announces has started), after each drag lands, and near the end. Close
 * moments collapse into one.
 */
export function stillTimes(events: TimelineEvent[], duration: number, settle = 0.9): number[] {
  const wanted: number[] = [];
  for (const e of events) {
    if (e.type === "say" || e.type === "chapter") wanted.push(e.t + settle);
    if (e.type === "drag" || e.type === "click" || e.type === "tap") wanted.push(e.t + settle);
  }
  wanted.push(duration - 0.3);
  const times: number[] = [];
  for (const t of wanted.map((t) => Math.min(Math.max(t, 0), Math.max(0, duration - 0.1))).sort((a, b) => a - b)) {
    if (times.length === 0 || t - times[times.length - 1]! >= 0.8) times.push(Math.round(t * 100) / 100);
  }
  return times;
}

/** Moves every event so the video starts at `trim` seconds. */
export function shift(events: TimelineEvent[], trim: number): TimelineEvent[] {
  return events.map((e) => ({ ...e, t: Math.max(0, Math.round((e.t - trim) * 1000) / 1000) }));
}

/** ffmpeg's freezedetect lines → stretches where nothing on screen changed. */
export function parseFreezes(log: string): { start: number; end: number; duration: number }[] {
  const out: { start: number; end: number; duration: number }[] = [];
  let start: number | null = null;
  for (const line of log.split("\n")) {
    const s = /freeze_start: ([0-9.]+)/.exec(line);
    if (s) start = Number(s[1]);
    const e = /freeze_end: ([0-9.]+)/.exec(line);
    if (e && start !== null) {
      out.push({ start, end: Number(e[1]), duration: Number(e[1]) - start });
      start = null;
    }
  }
  if (start !== null) out.push({ start, end: Number.NaN, duration: Number.NaN });
  return out;
}
