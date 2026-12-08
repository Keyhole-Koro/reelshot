export { defineConfig, defineReel, DEFAULT_VIEWPORTS, loadConfig, resolveConfig } from "./config.js";
export { record, writeIndex } from "./runner.js";
export type { RecordOptions } from "./runner.js";
export { recordTake } from "./take.js";
export { h264Encoder } from "./ffmpeg.js";
export type { TakeOptions } from "./take.js";
export { captionSpans, chapterSpans, stillTimes, toVtt, vttTime } from "./timeline.js";
export type {
  ChapterOptions,
  ClickOptions,
  Config,
  DragOptions,
  GotoOptions,
  MoveOptions,
  PointOptions,
  ReadingSpeed,
  Reel,
  ReelDefinition,
  SayOptions,
  Session,
  StartCommand,
  Still,
  TakeReport,
  Target,
  TimelineEvent,
  UserConfig,
  Viewport,
} from "./types.js";
