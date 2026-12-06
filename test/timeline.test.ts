import { test } from "node:test";
import assert from "node:assert/strict";
import { captionSpans, chapterSpans, clockTime, contextAt, parseFreezes, shift, stillTimes, toVtt, vttTime } from "../dist/timeline.js";
import { defaultBitrate, pickEncoder } from "../dist/ffmpeg.js";
import { describe as describeTarget } from "../dist/recorder.js";
import type { TimelineEvent } from "../dist/types.js";

const ev = (t: number, type: TimelineEvent["type"], text?: string): TimelineEvent => ({ t, type, ...(text === undefined ? {} : { text }) });

test("times for WebVTT and for people", () => {
  assert.equal(vttTime(0), "00:00:00.000");
  assert.equal(vttTime(75.25), "00:01:15.250");
  assert.equal(vttTime(3723.0004), "01:02:03.000");
  assert.equal(vttTime(-2), "00:00:00.000");
  assert.equal(clockTime(75.4), "1:15");
  assert.equal(clockTime(5), "0:05");
});

test("a caption lasts until the next caption, a clear, or the end", () => {
  const events = [ev(1, "say", "one"), ev(2, "click"), ev(4, "say", "two"), ev(6, "clear"), ev(7, "say", "three")];
  assert.deepEqual(captionSpans(events, 9), [
    { start: 1, end: 4, text: "one" },
    { start: 4, end: 6, text: "two" },
    { start: 7, end: 9, text: "three" },
  ]);
  // Past the end of the video: dropped; a caption cut by the end ends there.
  assert.deepEqual(captionSpans([ev(1, "say", "a"), ev(12, "say", "b")], 10), [{ start: 1, end: 10, text: "a" }]);
});

test("chapters run to the next chapter or the end", () => {
  const events = [ev(0.5, "chapter", "Start"), ev(3, "say", "x"), ev(5, "chapter", "Next")];
  assert.deepEqual(chapterSpans(events, 8), [
    { start: 0.5, end: 5, text: "Start" },
    { start: 5, end: 8, text: "Next" },
  ]);
});

test("WebVTT keeps cues apart and their text from ending a cue", () => {
  const vtt = toVtt([{ start: 1, end: 2.5, text: "a --> b\n\nc" }]);
  assert.equal(vtt, "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\na → b\nc\n");
});

test("what is on screen at a moment", () => {
  const events = [ev(1, "chapter", "A"), ev(2, "say", "hello"), ev(5, "clear"), ev(6, "chapter", "B")];
  assert.deepEqual(contextAt(events, 0.5), { caption: undefined, chapter: undefined });
  assert.deepEqual(contextAt(events, 3), { caption: "hello", chapter: "A" });
  assert.deepEqual(contextAt(events, 5.5), { caption: undefined, chapter: "A" });
  assert.deepEqual(contextAt(events, 7), { caption: undefined, chapter: "B" });
});

test("stills: after captions, chapters and actions, never two within 0.8s, one near the end", () => {
  const events = [ev(1, "say", "a"), ev(1.2, "click"), ev(4, "chapter", "c"), ev(9.8, "drag")];
  assert.deepEqual(stillTimes(events, 10), [1.9, 4.9, 9.7]);
  // Nothing happened: still one near the end.
  assert.deepEqual(stillTimes([], 3), [2.7]);
});

test("shifting the timeline to a trimmed video never goes below zero", () => {
  assert.deepEqual(shift([ev(0.2, "goto"), ev(2.5, "say", "x")], 0.5).map((e) => e.t), [0, 2]);
});

test("ffmpeg's freezedetect log becomes stretches", () => {
  const log = `[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 3.04
[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 7.2
[freezedetect @ 0x1] lavfi.freezedetect.freeze_end: 10.24
[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 15`;
  const out = parseFreezes(log);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { start: 3.04, end: 10.24, duration: 10.24 - 3.04 });
  assert.equal(out[1]!.start, 15);
  assert.ok(Number.isNaN(out[1]!.end));
});

test("the H.264 encoder: x264 first, then OpenH264, else none", () => {
  const list = " V....D libopenh264          OpenH264 H.264\n V....D libx264              libx264 H.264\n";
  assert.equal(pickEncoder(list), "libx264");
  assert.equal(pickEncoder(" V....D libopenh264          OpenH264 H.264\n V....D libsvtav1 x\n"), "libopenh264");
  assert.equal(pickEncoder(" V....D libsvtav1 x\n"), null);
  assert.equal(defaultBitrate(1280, 800), "1600k");
  assert.equal(defaultBitrate(390, 844), "700k");
});

test("targets are named for the timeline", () => {
  assert.equal(describeTarget("#name"), "#name");
  assert.equal(describeTarget({ x: 10.4, y: 20.6 }), "(10, 21)");
});
