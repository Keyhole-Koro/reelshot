// The contact sheet: every still of a take in one image, each with its time, chapter and caption,
// so someone who cannot watch the video (an LLM) can check what it shows in one look.

import { clockTime } from "./timeline.js";
import type { Still } from "./types.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function sheetHtml(take: { title: string; viewport: string; width: number; height: number; duration: number; stills: Still[]; warnings: string[] }): string {
  const portrait = take.height > take.width;
  const cell = portrait ? 220 : 420;
  const cols = portrait ? 6 : 3;
  const cells = take.stills
    .map(
      (s, i) => `<figure><img src="${esc(s.file)}" width="${cell}" height="${Math.round((cell * take.height) / take.width)}" alt="">
<figcaption><b>${i + 1}</b> <span class="t">${clockTime(s.t)} (${s.t.toFixed(1)}s)</span>${s.chapter ? ` <span class="ch">${esc(s.chapter)}</span>` : ""}<br>${s.caption ? esc(s.caption) : '<span class="none">(no caption)</span>'}</figcaption></figure>`,
    )
    .join("\n");
  const warnings = take.warnings.length ? `<ul class="warn">${take.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:16px;background:#f4f4f2;color:#1a1a19;font:13px/1.45 system-ui,"Noto Sans CJK JP","Hiragino Sans",sans-serif;width:${cols * (cell + 16) + 16}px}
h1{font-size:16px;margin:0 0 4px}p{margin:0 0 12px;color:#5f5e5a}
.grid{display:grid;grid-template-columns:repeat(${cols},${cell}px);gap:16px}
figure{margin:0}img{display:block;border:1px solid #cfcdc7;background:#fff}
figcaption{margin-top:4px}b{display:inline-block;min-width:1.6em;padding:0 4px;border-radius:4px;background:#2f5bd3;color:#fff;text-align:center}
.t{color:#5f5e5a}.ch{color:#8f5407;font-weight:600}.none{color:#8b8a85}
.warn{margin:0 0 12px;padding:8px 12px 8px 28px;background:#fff4e0;border-radius:6px;color:#8f5407}
</style></head><body><h1>${esc(take.title)} — ${esc(take.viewport)}</h1>
<p>${take.width}×${take.height}, ${clockTime(take.duration)} (${take.duration.toFixed(1)}s), ${take.stills.length} stills</p>
${warnings}<div class="grid">${cells}</div></body></html>`;
}
