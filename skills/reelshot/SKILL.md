---
name: reelshot
description: Record a demo video of a web app with reelshot — a scripted walkthrough with a drawn pointer, captions and chapters, encoded to MP4 — and check what it shows from its stills, since you cannot watch video. Use when asked for a demo video, a screencast, a walkthrough or a "show me it working" video of a UI, or to re-record one after a change.
---

# Recording a demo video with reelshot

reelshot drives the app with Playwright, draws a pointer, press rings and captions over it,
records it, and gives you files you **can** read: a contact sheet of stills with their times
and captions, one still per caption/chapter/action, a timeline and warnings. You never see the
video itself, so the stills are how you check it.

## 1. Set up (once per repository)

```bash
npx reelshot init            # reelshot.config.ts, reels/example.reel.ts, this skill
```

In `reelshot.config.ts`, say where the app is, and do the slow or private parts once in `setup`:

```ts
import { defineConfig } from "@keyhole-koro/reelshot";

export default defineConfig({
  // An app that is already running:
  baseUrl: "http://localhost:5173",
  // ...or one reelshot starts and stops (polls `url` until it answers):
  // start: { command: "npm run dev", url: "http://localhost:5173" },
  async setup({ baseUrl }) {
    // Seed data, sign in once, and hand the reels what they need.
    return { storageState: "reels/.auth.json", state: { pageId: "abc" } };
  },
});
```

`setup` can also return `baseUrl` (a server it started) and `teardown`. Keep secrets out of the
reel files and the output: captions and stills are meant to be shared.

## 2. Write a reel

One file per video in `reels/*.reel.ts`:

```ts
import { defineReel } from "@keyhole-koro/reelshot";

export default defineReel({
  id: "invite-flow",          // lowercase, digits, "-"; the output folder's name
  title: "Inviting a teammate",
  viewports: ["pc", "phone"], // configured viewports (default: pc 1280×800, phone 390×844)
  async run(r) {
    await r.goto("/settings");
    await r.say("Invite people from Settings");          // caption; waits while it is read
    await r.chapter("Send an invite");                    // chapter card + chapters file
    await r.click("text=Invite");                         // pointer glides there, ring, click
    await r.click("#email");
    await r.type("sam@example.com");
    await r.click(r.page.getByRole("button", { name: "Send" }));
    await r.waitFor("text=Invite sent");                  // wait without drawing anything
    await r.say("The invite is on its way");
  },
});
```

| Step | Does |
| --- | --- |
| `r.goto(path, { waitUntil })` | Opens `baseUrl + path` (waits for `load` unless told otherwise). The video starts at the first page shown. |
| `r.say(text, { wait })` | Caption at the bottom until the next one. Waits ~75 ms per character (1.4–4.2 s); `wait: 0` goes on at once. Keep it under 70 characters (40 on phones). |
| `r.clear()` | Removes the caption. |
| `r.chapter(title, { id, card })` | A card for 1.3 s (`card: false`: none), a chapter in `chapters.vtt` and `report.json` (with `id`), a still. |
| `r.move(target)` / `r.click(target)` | Pointer glides there (`{ ms }`), then clicks with a ring. |
| `r.drag(from, to, { hold, ms })` | Press, move, hold (`hold` ms, so drop targets show), release. Works from one frame into another. |
| `r.tap(target)` | A finger tap (phone viewports) with a ring. |
| `r.type(text)` / `r.press(key)` | Keyboard, into whatever has the focus. |
| `r.scroll(target or null, y)` | Smoothly scrolls an element (or the page by wheel). |
| `r.waitFor(target)` / `r.pause(ms)` | Wait for something to show / wait. |
| `r.note(text)` | A line in the timeline only. |
| `r.point(target, { x, y, dx, dy })` | A point in a target's box (0..1), e.g. a drop at the right edge: `r.point(area, { x: 1, dx: -12 })`. |
| `r.frame(selector)` | A frame: `r.click(r.frame("#preview").locator("a"))`. Nest for frames in frames. |
| `r.readingTime(text)` | The milliseconds `say` would wait for this text. |
| `r.page`, `r.viewport`, `r.state` | The Playwright page, the viewport, what `setup` (or the reel's `prepare`) returned. |

A target is a Playwright locator (also inside frames), a CSS/text selector on the page, or a
point `{ x, y }` in page pixels. Points let a drag end anywhere, even outside any element.

Viewport-specific steps: `if (r.viewport.hasTouch) await r.tap(...); else await r.click(...)`.

## 3. Record

```bash
npx reelshot record --only invite-flow              # every viewport of that reel
npx reelshot record --only invite-flow --viewport pc
```

Per reel and viewport, in `reels-out/<id>/<viewport>/`: `video.mp4` (H.264), `poster.jpg`,
`captions.vtt`, `chapters.vtt`, `stills/NN-<time>s.jpg`, **`sheet.png`**, `timeline.json`,
`report.json`. `reels-out/index.html` shows every take with its chapters. The command exits 1
when a take stopped on an error (the video up to there is still written).

## 4. Check it — always, before saying it is done

1. **Read `sheet.png`** (the Read tool shows images). Each still has its number, time, chapter
   and caption. Check that every step you scripted is visible: the right screen, the result of
   each click and drag, captions that match what is on screen.
2. **Read the warnings** printed by `record` (also at the top of the sheet and in
   `report.json`):
   - *Nothing on screen changed from …s to …s*: a step waited for something that never came, or a
     pause is too long. Shorten it or wait for the right thing.
   - *Caption longer than …*: shorten it.
   - *page error / console error*: the app failed during the take; look at it before sharing.
   - *The take stopped: Step "click …" failed*: the selector did not match (hidden, inside a
     frame: use `r.frame(...)`, or a different text). Fix and record again.
3. For a closer look at one moment: `npx reelshot frame <id> <seconds> --viewport pc` writes a
   PNG and prints its path; read it.
4. `timeline.json` lists every step with its time in the video, for chapter links or captions
   elsewhere.

Re-record after every fix: takes are cheap, and an unchecked video is how a wrong screen ends up
in front of people.

## Pitfalls reelshot already handles

- Headless browsers record no mouse pointer: reelshot draws one (and hides it on touch viewports).
- The video has exactly the viewport's size; other sizes leave grey margins.
- The overlay is drawn in the top document only, so it shows over frames, and it survives pages
  whose CSP forbids eval or inline styles.
- The blank page before the first `goto` is trimmed off.

## Sharing

Hand over the MP4 (plays everywhere) with `poster.jpg`. Captions are burned into the video, so
it reads fine without the VTT files. Some hosts reject `.vtt`; a few (and Safari with them) need
servers that answer HTTP Range requests to play video.
