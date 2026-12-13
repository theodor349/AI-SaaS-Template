import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { MetadataRoute } from "next";
import { appConfig } from "@/app.config";
import { pwaAssetPath, pwaScreenshots } from "./assets";

type FormFactor = "narrow" | "wide";
type Screenshot = { src: string; width: number; height: number; formFactor: FormFactor };

// An app shows what it looks like in Chrome's install sheet by putting PNG captures of
// its screens in this folder. Portrait images are the phone screenshots and landscape
// images the desktop ones, shown in file name order. A form factor with no image gets
// the drawn card from app/pwa/[asset]/route.tsx. Capture invented data, never real users'.
const INSTALL_SCREENSHOTS_DIR = "public/install-screenshots";
const INSTALL_SCREENSHOTS_URL = "/install-screenshots";

// Chrome drops screenshots outside these limits, and the ones in a form factor whose
// aspect ratio differs from the first. The build fails instead, so nobody wonders why the
// install sheet shows fewer images than the folder holds.
const MIN_SIDE = 320;
const MAX_SIDE = 3840;
const MAX_ASPECT_RATIO = 2.3;

const PNG_SIGNATURE = "89504e470d0a1a0a";

// The manifest's screenshots. The manifest is prerendered when the app builds, so a
// changed folder needs a new build.
export function manifestScreenshots(dir = path.join(process.cwd(), INSTALL_SCREENSHOTS_DIR)): MetadataRoute.Manifest["screenshots"] {
  const supplied = suppliedScreenshots(dir);
  const label = `${appConfig.appName} — ${appConfig.tagline}`;
  return (["narrow", "wide"] as const).flatMap((formFactor) => {
    const own = supplied.filter((screenshot) => screenshot.formFactor === formFactor);
    const shown = own.length > 0 ? own : drawnScreenshots(formFactor);
    return shown.map(({ src, width, height }) => ({
      src,
      sizes: `${width}x${height}`,
      type: "image/png",
      form_factor: formFactor,
      label,
    }));
  });
}

function drawnScreenshots(formFactor: FormFactor): Screenshot[] {
  return pwaScreenshots
    .filter((screenshot) => screenshot.formFactor === formFactor)
    .map(({ name, width, height }) => ({ src: pwaAssetPath(name), width, height, formFactor }));
}

function suppliedScreenshots(dir: string): Screenshot[] {
  const screenshots = listFiles(dir).map((name) => {
    const file = `${INSTALL_SCREENSHOTS_DIR}/${name}`;
    if (path.extname(name).toLowerCase() !== ".png") {
      throw new Error(`${file} isn't a PNG. Install screenshots must be PNG images.`);
    }
    const { width, height } = pngSize(readFileSync(path.join(dir, name)), file);
    checkSize(file, width, height);
    const formFactor: FormFactor = width > height ? "wide" : "narrow";
    return { src: `${INSTALL_SCREENSHOTS_URL}/${encodeURIComponent(name)}`, width, height, formFactor, file };
  });
  for (const formFactor of ["narrow", "wide"] as const) {
    const [first, ...rest] = screenshots.filter((screenshot) => screenshot.formFactor === formFactor);
    const different = rest.find(({ width, height }) => width * first.height !== height * first.width);
    if (different) {
      throw new Error(
        `${different.file} is ${different.width}x${different.height}, a different aspect ratio from ${first.file} at ${first.width}x${first.height}. Chrome shows only the ${formFactor} screenshots that match the first one, so give them all the same aspect ratio.`,
      );
    }
  }
  return screenshots.map(({ src, width, height, formFactor }) => ({ src, width, height, formFactor }));
}

// The folder's files in name order, without hidden files such as .DS_Store. A missing
// folder means the app supplies no screenshots.
function listFiles(dir: string) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

// A PNG starts with its signature and then the IHDR chunk, which holds the width and height.
function pngSize(bytes: Buffer, file: string) {
  if (bytes.length < 24 || bytes.subarray(0, 8).toString("hex") !== PNG_SIGNATURE || bytes.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error(`${file} isn't a valid PNG image.`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function checkSize(file: string, width: number, height: number) {
  const size = `${file} is ${width}x${height}.`;
  if (width === height) {
    throw new Error(`${size} Install screenshots must be portrait for phones or landscape for desktops, not square.`);
  }
  if (Math.min(width, height) < MIN_SIDE || Math.max(width, height) > MAX_SIDE) {
    throw new Error(`${size} Each side of an install screenshot must be between ${MIN_SIDE} and ${MAX_SIDE} pixels.`);
  }
  if (Math.max(width, height) > MAX_ASPECT_RATIO * Math.min(width, height)) {
    throw new Error(`${size} An install screenshot's long side can be at most ${MAX_ASPECT_RATIO} times its short side.`);
  }
}
