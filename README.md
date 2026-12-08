# @keyhole-koro/reelshot

Scripted demo videos of web apps, made to be set up and checked by an LLM agent:
flowshot's sibling for video.

A reel is a short script — `say`, `chapter`, `click`, `drag`, `type`, `tap` — that reelshot
runs with Playwright while it draws a pointer, press rings, captions and chapter cards over the
app. Each take becomes an H.264 MP4 and, because an agent cannot watch a video, a **contact sheet**
of stills (one per caption, chapter and action, each with its time and caption), a timeline and
warnings (nothing moved for a long time, captions too long, page errors, a step that failed).

```bash
npm install -D @keyhole-koro/reelshot playwright
npx playwright install chromium     # once
npx reelshot init                   # config, an example reel, the agent skill
npx reelshot record                 # reels-out/<id>/<viewport>/video.mp4, sheet.png, ...
```

From GitHub instead of npm: `npm install -D github:Keyhole-Koro/reelshot playwright` (it builds
itself on install).

Needs Node 22.18+ (reel and config files are TypeScript, run as is) and `ffmpeg` with an H.264
encoder (libx264, or libopenh264 as in Fedora's ffmpeg-free).

## A reel

```ts
import { defineReel } from "@keyhole-koro/reelshot";

export default defineReel({
  id: "tasks",
  title: "Adding a task",
  async run(r) {
    await r.goto("/");
    await r.say("A small task list");
    await r.chapter("Add a task");
    await r.click("#name");
    await r.type("Record the demo");
    await r.click("text=Add");
    await r.say("The new task is at the bottom of the list");
    const range = r.page.locator("#volume");
    await r.drag(await r.point(range, { x: 0.15 }), await r.point(range, { x: 0.85 }));
    await r.click(r.frame("#help").locator("#ok"));   // inside a frame
  },
});
```

`example/` has this reel and a tiny site: `npm run example:record`.

## Config

```ts
import { defineConfig } from "@keyhole-koro/reelshot";

export default defineConfig({
  baseUrl: "http://localhost:5173",                        // an app that is running, or:
  start: { command: "npm run dev", url: "http://localhost:5173" },
  async setup({ baseUrl }) {                               // once: seed, sign in
    return { storageState: "auth.json", state: { id: "abc" } };
  },
  viewports: [                                             // default: pc 1280×800, phone 390×844
    { name: "pc", width: 1280, height: 800 },
    { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  ],
  outDir: "reels-out",
});
```

## Commands

| Command | Does |
| --- | --- |
| `reelshot init [--skills-dir dir] [--force]` | Starter config and reel; copies the agent skill to `.claude/skills` |
| `reelshot record [--only a,b] [--viewport pc] [--keep-raw]` | Records; per take: `video.mp4`, `poster.jpg`, `captions.vtt`, `chapters.vtt`, `stills/`, `sheet.png`, `timeline.json`, `report.json`; and `index.html` for all |
| `reelshot frame <id> <seconds> [--viewport pc]` | One frame as PNG, to look at closely |
| `reelshot list [--json]` | Reels and what was recorded |
| `reelshot index` | Rebuilds `index.html` |

The agent skill (`skills/reelshot/SKILL.md`) explains the steps, how to read the contact sheet,
and what each warning means.

## From another tool

`recordTake` records one take with a browser you already have, so a tool that knows how to start
and sign in to the app ([flowshot](https://github.com/Keyhole-Koro/flowshot) does) makes videos
without a reelshot config:

```ts
import { recordTake } from "@keyhole-koro/reelshot";

const report = await recordTake({
  browser,                                                   // a launched Playwright browser
  viewport: { name: "pc", width: 1280, height: 800 },
  dir: "out/reels/signup/pc",                                 // emptied first
  id: "signup",
  baseUrl: "http://localhost:3000",
  prepareContext: (context) => context.addCookies(cookies),  // before the page opens
  prepare: (page) => page.route("**/api/flags", mockFlags),  // once the page exists
  async run(r) {
    await r.goto("/signup", { waitUntil: "networkidle" });
    await r.chapter("The form", { id: "form", card: false }); // in report.chapters with its id
    await r.say("Fill in the form", { wait: 600 });
    await r.page.getByLabel("Email").fill("a@example.com");  // plain Playwright works too
  },
});
// report.ok, report.files.video, report.chapters ([{ t, title, id }]), report.warnings
```

Plain Playwright clicks (`locator.click()`) on the page show in the video too: the pointer follows
the real one, and a ring flashes where it presses. Inside a frame they show nothing; use
`r.click(r.frame("#frame").locator(...))` there. `r.click` glides to its target first, so it reads
better anyway.

## License

MIT

## Releasing

Bump `version` in `package.json` on `main`, then `git push origin main:publish`. The publish
workflow tests it and puts the new version on npm with trusted publishing (no token is stored);
see `.github/workflows/publish.yml` for the one-time setup.
