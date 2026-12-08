// ffmpeg and ffprobe, as the recorder uses them: encode the browser's WebM into an H.264 MP4
// that every browser plays, pull stills, and find stretches where nothing moved.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseFreezes } from "./timeline.js";

const run = promisify(execFile);

export type H264Encoder = "libx264" | "libopenh264";

/** The H.264 encoder this ffmpeg has, preferring x264; null when it has none. */
export function pickEncoder(encoderList: string): H264Encoder | null {
  if (/^\s*V\S*\s+libx264\s/m.test(encoderList)) return "libx264";
  if (/^\s*V\S*\s+libopenh264\s/m.test(encoderList)) return "libopenh264";
  return null;
}

let cached: H264Encoder | null | undefined;

export async function h264Encoder(): Promise<H264Encoder | null> {
  if (cached !== undefined) return cached;
  try {
    const { stdout } = await run("ffmpeg", ["-hide_banner", "-encoders"], { maxBuffer: 8 * 1024 * 1024 });
    cached = pickEncoder(stdout);
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === "ENOENT") throw new Error("ffmpeg is not installed. Install it (e.g. `sudo dnf install ffmpeg-free` or `brew install ffmpeg`) and record again.");
    throw e;
  }
  return cached;
}

/** A bitrate that keeps text sharp in screen recordings without getting huge. */
export function defaultBitrate(width: number, height: number): string {
  const pixels = width * height;
  return `${Math.round(Math.min(4000, Math.max(700, pixels / 640)))}k`;
}

export async function encode(input: string, output: string, options: { trim: number; bitrate: string }): Promise<H264Encoder> {
  const encoder = await h264Encoder();
  if (!encoder) throw new Error("This ffmpeg has no H.264 encoder (libx264 or libopenh264). Install a build with one; the WebM is kept next to the report.");
  const quality = encoder === "libx264" ? ["-preset", "veryfast", "-crf", "24"] : ["-b:v", options.bitrate];
  try {
    await run("ffmpeg", [
      "-y", "-loglevel", "error",
      "-ss", options.trim.toFixed(3), "-i", input,
      "-c:v", encoder, ...quality,
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
      output,
    ]);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new Error("ffmpeg is not installed. Install it (e.g. `sudo dnf install ffmpeg-free` or `brew install ffmpeg`) and record again; the WebM is kept next to the report.");
    throw e;
  }
  return encoder;
}

export async function duration(file: string): Promise<number> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  const d = Number(stdout.trim());
  if (!Number.isFinite(d)) throw new Error(`ffprobe could not read the length of ${file}.`);
  return d;
}

/** One frame at `t` seconds, as JPEG or PNG by the output's extension. */
export async function frame(file: string, t: number, output: string): Promise<void> {
  await run("ffmpeg", ["-y", "-loglevel", "error", "-ss", Math.max(0, t).toFixed(3), "-i", file, "-frames:v", "1", "-q:v", "3", output]);
}

/** Stretches of at least `seconds` where nothing on screen changed. */
export async function freezes(file: string, seconds: number): Promise<{ start: number; end: number; duration: number }[]> {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-i", file, "-vf", `freezedetect=n=0.003:d=${seconds}`, "-map", "0:v", "-f", "null", "-"], { maxBuffer: 32 * 1024 * 1024 });
  return parseFreezes(stderr);
}
