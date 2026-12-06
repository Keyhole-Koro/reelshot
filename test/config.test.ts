import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { findReelFiles, loadReels, resolveConfig } from "../dist/config.js";

test("defaults: two viewports, reels/*.reel.*, reels-out", () => {
  const c = resolveConfig({}, "/project");
  assert.deepEqual(c.viewports.map((v) => [v.name, v.width, v.height]), [["pc", 1280, 800], ["phone", 390, 844]]);
  assert.equal(c.outDir, "reels-out");
  assert.equal(c.root, "/project");
  assert.equal(c.stillWarning, 6);
  assert.deepEqual(resolveConfig({ readingSpeed: { perChar: 50, min: 1000, max: 3000 } }, "/p").readingSpeed, { perChar: 50, min: 1000, max: 3000 });
});

test("viewports must have names, sizes, and no twins", () => {
  assert.throws(() => resolveConfig({ viewports: [{ name: "PC", width: 1, height: 1 }] }, "/p"), /lowercase/);
  assert.throws(() => resolveConfig({ viewports: [{ name: "a", width: 0, height: 1 }] }, "/p"), /width and a height/);
  assert.throws(() => resolveConfig({ viewports: [{ name: "a", width: 1, height: 1 }, { name: "a", width: 2, height: 2 }] }, "/p"), /twice/);
});

test("reel files are found by pattern, each once, sorted; ids must be unique", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "reelshot-"));
  await mkdir(path.join(root, "reels"));
  const reel = (id: string) => `export default { id: ${JSON.stringify(id)}, run: async () => {} };\n`;
  await writeFile(path.join(root, "reels", "b.reel.mjs"), reel("b"));
  await writeFile(path.join(root, "reels", "a.reel.mjs"), reel("a"));
  await writeFile(path.join(root, "reels", "notes.mjs"), reel("x"));
  const config = resolveConfig({ reels: ["reels/*.reel.mjs", "reels/a.reel.mjs", "missing/*.reel.mjs"] }, root);
  assert.deepEqual((await findReelFiles(config)).map((f) => path.basename(f)), ["a.reel.mjs", "b.reel.mjs"]);
  assert.deepEqual((await loadReels(config)).map((r) => r.reel.id), ["a", "b"]);
  await writeFile(path.join(root, "reels", "c.reel.mjs"), reel("a"));
  await assert.rejects(loadReels(config), /used by both/);
  // A new file: Node keeps a module it has imported, so rewriting c.reel.mjs would not be read again.
  await rm(path.join(root, "reels", "c.reel.mjs"));
  await writeFile(path.join(root, "reels", "d.reel.mjs"), reel("Bad Id"));
  await assert.rejects(loadReels(config), /lowercase/);
});
