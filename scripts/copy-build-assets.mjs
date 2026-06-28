import { cp, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const copies = [
  ["src/popup/popup.html", "build/popup/popup.html"],
  ["src/popup/popup.css", "build/popup/popup.css"],
  ["src/validation/text-extraction.html", "build/validation/text-extraction.html"],
  ["src/validation/text-extraction.css", "build/validation/text-extraction.css"],
  ["src/validation/highlighting.html", "build/validation/highlighting.html"],
  ["src/validation/highlighting.css", "build/validation/highlighting.css"],
  ["vendor/piper", "build/vendor/piper"],
];

export async function copyBuildAssets({ skipVendor = false } = {}) {
  for (const [from, to] of copies) {
    if (skipVendor && from.startsWith("vendor/")) continue;

    const target = resolve(to);
    await mkdir(dirname(target), { recursive: true });
    await cp(resolve(from), target, { recursive: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await copyBuildAssets({ skipVendor: process.argv.includes("--skip-vendor") });
}
