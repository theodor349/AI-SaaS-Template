// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { manifestScreenshots } from "./screenshots";

let dir: string;

beforeEach(() => {
  dir = path.join(mkdtempSync(path.join(tmpdir(), "install-screenshots-")), "install-screenshots");
  mkdirSync(dir);
});

afterEach(() => rmSync(path.dirname(dir), { recursive: true, force: true }));

// The start of a PNG: its signature and the IHDR chunk with the image's size.
function png(width: number, height: number) {
  const bytes = Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a", "hex").copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

const shown = () => manifestScreenshots(dir)?.map(({ src, sizes, form_factor }) => ({ src, sizes, form_factor }));

test("an app without screenshots shows the drawn cards", () => {
  rmSync(dir, { recursive: true });
  expect(shown()).toEqual([
    { src: "/pwa/screenshot-narrow.png", sizes: "1080x1920", form_factor: "narrow" },
    { src: "/pwa/screenshot-wide.png", sizes: "1920x1080", form_factor: "wide" },
  ]);
});

test("an app's screenshots replace the drawn card of their form factor, in name order", () => {
  writeFileSync(path.join(dir, "2-history.png"), png(1170, 2532));
  writeFileSync(path.join(dir, "1-today.png"), png(1170, 2532));
  writeFileSync(path.join(dir, ".DS_Store"), "");
  expect(shown()).toEqual([
    { src: "/install-screenshots/1-today.png", sizes: "1170x2532", form_factor: "narrow" },
    { src: "/install-screenshots/2-history.png", sizes: "1170x2532", form_factor: "narrow" },
    { src: "/pwa/screenshot-wide.png", sizes: "1920x1080", form_factor: "wide" },
  ]);

  writeFileSync(path.join(dir, "desktop.png"), png(2880, 1800));
  expect(shown()?.at(-1)).toEqual({ src: "/install-screenshots/desktop.png", sizes: "2880x1800", form_factor: "wide" });
});

test.each([
  ["a JPEG", "today.jpg", png(1170, 2532), /isn't a PNG/],
  ["a file that isn't a PNG", "today.png", Buffer.from("not an image"), /isn't a valid PNG/],
  ["a square image", "today.png", png(1080, 1080), /not square/],
  ["a side under 320 pixels", "today.png", png(300, 600), /between 320 and 3840/],
  ["a side over 3840 pixels", "today.png", png(2000, 4000), /between 320 and 3840/],
  ["a long side over 2.3 times the short side", "today.png", png(400, 1000), /at most 2.3 times/],
])("the build fails on %s", (_case, name, bytes, message) => {
  writeFileSync(path.join(dir, name), bytes);
  expect(() => manifestScreenshots(dir)).toThrow(message);
});

test("the build fails when a form factor's screenshots differ in aspect ratio", () => {
  writeFileSync(path.join(dir, "1-today.png"), png(1170, 2532));
  writeFileSync(path.join(dir, "2-history.png"), png(1080, 1920));
  expect(() => manifestScreenshots(dir)).toThrow(/2-history\.png is 1080x1920, a different aspect ratio/);
});
