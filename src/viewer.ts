// index.html in the output directory: every take with its video, chapters, stills and warnings.

import { clockTime } from "./timeline.js";
import type { TakeReport } from "./types.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function viewerHtml(takes: (TakeReport & { dir: string })[], chapters: Record<string, { t: number; title: string }[]>): string {
  const sections = takes
    .map((take) => {
      const key = `${take.reel}/${take.viewport}`;
      const rel = (f?: string) => (f ? `${take.dir}/${f}` : "");
      const chap = (chapters[key] ?? [])
        .map((c) => `<li><button type="button" data-seek="${c.t}">${clockTime(c.t)}</button> ${esc(c.title)}</li>`)
        .join("");
      const portrait = take.size.height > take.size.width;
      return `<section>
<h2>${esc(take.title ?? take.reel)} <small>${esc(take.viewport)} · ${clockTime(take.duration)}${take.ok ? "" : " · <span class=bad>failed</span>"}</small></h2>
${take.error ? `<p class="bad">${esc(take.error)}</p>` : ""}
${take.warnings.length ? `<ul class="warn">${take.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
<div class="row${portrait ? " portrait" : ""}">
${take.files.video ? `<video controls playsinline preload="metadata" src="${esc(rel(take.files.video))}"${take.files.poster ? ` poster="${esc(rel(take.files.poster))}"` : ""} width="${take.size.width}" height="${take.size.height}">${take.files.captions ? `<track kind="captions" src="${esc(rel(take.files.captions))}" srclang="und" label="Captions" default>` : ""}</video>` : "<p>No video.</p>"}
${chap ? `<ol class="chapters">${chap}</ol>` : ""}
</div>
<p class="files">${take.files.sheet ? `<a href="${esc(rel(take.files.sheet))}">Contact sheet</a> · ` : ""}<a href="${esc(rel(take.files.timeline))}">timeline.json</a></p>
</section>`;
    })
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>reelshot</title><style>
:root{color-scheme:light dark;--bg:#f8f8f7;--text:#1a1a19;--muted:#5f5e5a;--accent:#2f5bd3;--surface:#fff;--border:#e4e3df}
@media (prefers-color-scheme: dark){:root{--bg:#141413;--text:#ecebe8;--muted:#a9a8a2;--accent:#7c9dff;--surface:#1c1c1b;--border:#2f2f2c}}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 system-ui,"Noto Sans CJK JP",sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px 64px}h1{font-size:22px;margin:0 0 16px}
section{margin:0 0 40px}h2{font-size:17px;margin:0 0 8px}small{color:var(--muted);font-weight:400}
.row{display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:16px;align-items:start}.row.portrait{grid-template-columns:minmax(0,320px) minmax(0,1fr)}
video{width:100%;height:auto;background:#000;border-radius:8px}
.chapters{margin:0;padding-left:1.2em}.chapters button{font:inherit;border:1px solid var(--border);background:var(--surface);color:var(--accent);border-radius:6px;padding:0 6px;cursor:pointer}
.warn{background:#fff4e0;color:#8f5407;border-radius:6px;padding:8px 12px 8px 28px}.bad{color:#c0362c}.files a{color:var(--accent)}
@media (max-width:720px){.row,.row.portrait{grid-template-columns:1fr}}
</style></head><body><main><h1>reelshot</h1>
${sections || "<p>Nothing recorded yet: <code>npx reelshot record</code>.</p>"}
</main><script>
for (const b of document.querySelectorAll("button[data-seek]")) b.addEventListener("click", () => {
  const v = b.closest("section").querySelector("video"); if (!v) return; v.currentTime = Number(b.dataset.seek); v.play();
});
</script></body></html>`;
}
