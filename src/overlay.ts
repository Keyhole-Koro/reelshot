// What is drawn over the app while recording: the pointer, a ring where it presses (or a finger
// taps), the caption, and a card for a new chapter. It lives in the top document only, so it shows
// over frames too; positions come from the recorder in page coordinates.
//
// Playwright serializes this function into every document (`addInitScript`): it must not use
// anything from outside itself.

export interface OverlayOptions {
  /** A phone: no arrow, a ring for taps. */
  touch: boolean;
}

export function overlay(options: OverlayOptions): void {
  if (window.top !== window) return;
  const ids = { cursor: "reelshot-cursor", ring: "reelshot-ring", caption: "reelshot-caption", card: "reelshot-card" };
  const make = (): boolean => {
    if (!document.body) return false;
    if (document.getElementById(ids.cursor)) return true;
    const small = window.innerWidth <= 520;
    // A constructed stylesheet: a page whose CSP forbids inline <style> still takes it.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync([
      `#${ids.cursor}{position:fixed;left:-60px;top:-60px;z-index:2147483647;pointer-events:none;transform:translate(-4px,-3px)}`,
      `#${ids.cursor} svg{display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.5))}`,
      `#${ids.ring}{position:fixed;left:-60px;top:-60px;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid #2f5bd3;background:rgba(47,91,211,.2);z-index:2147483646;pointer-events:none;opacity:0;transform:scale(.6);transition:opacity .12s,transform .12s}`,
      `#${ids.ring}.on{opacity:1;transform:scale(1)}`,
      `#${ids.caption}{position:fixed;left:50%;bottom:${small ? 84 : 26}px;transform:translateX(-50%);width:max-content;max-width:min(940px,92vw);box-sizing:border-box;padding:${small ? "10px 14px" : "12px 24px"};border-radius:12px;background:rgba(20,20,19,.88);color:#fff;font:600 ${small ? 15 : 21}px/1.5 system-ui,"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP",sans-serif;z-index:2147483645;pointer-events:none;text-align:center;opacity:0;transition:opacity .25s}`,
      `#${ids.caption}.on{opacity:1}`,
      `#${ids.card}{position:fixed;inset:0;display:grid;place-items:center;z-index:2147483644;pointer-events:none;opacity:0;transition:opacity .3s}`,
      `#${ids.card}.on{opacity:1}`,
      `#${ids.card} span{max-width:80vw;padding:${small ? "14px 18px" : "18px 30px"};border-radius:14px;background:rgba(20,20,19,.9);color:#fff;font:700 ${small ? 20 : 30}px/1.4 system-ui,"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP",sans-serif;text-align:center}`,
    ].join("\n"));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const cursor = document.createElement("div");
    cursor.id = ids.cursor;
    cursor.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2l15.5 11.3-6.7 1.1 3.4 6.9-3 1.5-3.5-7L4 20.3z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    if (options.touch) cursor.style.display = "none";
    const ring = document.createElement("div");
    ring.id = ids.ring;
    const caption = document.createElement("div");
    caption.id = ids.caption;
    const card = document.createElement("div");
    card.id = ids.card;
    card.append(document.createElement("span"));
    document.body.append(card, caption, ring, cursor);
    return true;
  };
  const el = (id: string): HTMLElement | null => (make() ? document.getElementById(id) : null);
  let flashes = 0;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  const api = {
    /** Presses the overlay showed on its own (for tests). */
    get flashes() {
      return flashes;
    },
    move(x: number, y: number) {
      for (const id of [ids.cursor, ids.ring]) {
        const e = el(id);
        if (e) {
          e.style.left = `${x}px`;
          e.style.top = `${y}px`;
        }
      }
    },
    press(on: boolean) {
      clearTimeout(flashTimer);
      el(ids.ring)?.classList.toggle("on", on);
    },
    say(text: string) {
      const e = el(ids.caption);
      if (!e) return;
      if (!text) {
        e.classList.remove("on");
        return;
      }
      e.textContent = text;
      e.classList.add("on");
    },
    card(text: string) {
      const e = el(ids.card);
      if (!e) return;
      if (!text) {
        e.classList.remove("on");
        return;
      }
      (e.firstElementChild as HTMLElement).textContent = text;
      e.classList.add("on");
    },
  };
  (window as unknown as { __reelshot: unknown }).__reelshot = api;
  // A script may click without the recorder (a plain Playwright click): the pointer follows the real
  // one, and a press it did not draw flashes the ring. The recorder turns the ring on before its own
  // presses, so those are not drawn twice.
  // Only the top page is watched: a plain click inside a frame shows nothing (r.click does).
  const report = (x: number, y: number) => {
    try {
      const told = (window as unknown as { __reelshotPointer?: (x: number, y: number) => Promise<void> }).__reelshotPointer?.(x, y);
      told?.catch(() => {});
    } catch {}
  };
  window.addEventListener("pointermove", (e) => {
    if (!e.isTrusted) return;
    api.move(e.clientX, e.clientY);
    report(e.clientX, e.clientY);
  }, { capture: true, passive: true });
  window.addEventListener("pointerdown", (e) => {
    if (!e.isTrusted) return;
    report(e.clientX, e.clientY);
    const ring = el(ids.ring);
    if (!ring || ring.classList.contains("on")) return;
    api.move(e.clientX, e.clientY);
    ring.classList.add("on");
    flashes++;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => ring.classList.remove("on"), 400);
  }, { capture: true, passive: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => make());
  else make();
}
