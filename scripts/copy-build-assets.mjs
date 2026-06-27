import { cp, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const copies = [
  ["src/manifest.json", "build/manifest.json"],
  ["src/popup/popup.html", "build/popup/popup.html"],
  ["src/popup/popup.css", "build/popup/popup.css"],
  ["src/validation/text-extraction.html", "build/validation/text-extraction.html"],
  ["src/validation/text-extraction.css", "build/validation/text-extraction.css"],
  ["src/validation/highlighting.html", "build/validation/highlighting.html"],
  ["src/validation/highlighting.css", "build/validation/highlighting.css"],
  ["vendor/piper", "build/vendor/piper"],
];

const shouldSkipVendor = process.argv.includes("--skip-vendor");

for (const [from, to] of copies) {
  if (shouldSkipVendor && from.startsWith("vendor/")) continue;

  const target = resolve(to);
  await mkdir(dirname(target), { recursive: true });
  await cp(resolve(from), target, { recursive: true });
}
