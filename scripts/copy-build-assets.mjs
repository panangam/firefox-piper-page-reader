import { cp, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const copies = [
  ["src/manifest.json", "build/manifest.json"],
  ["src/popup/popup.html", "build/popup/popup.html"],
  ["src/popup/popup.css", "build/popup/popup.css"],
  ["src/validation/text-extraction.html", "build/validation/text-extraction.html"],
  ["src/validation/text-extraction.css", "build/validation/text-extraction.css"],
  ["vendor/piper", "build/vendor/piper"],
];

for (const [from, to] of copies) {
  const target = resolve(to);
  await mkdir(dirname(target), { recursive: true });
  await cp(resolve(from), target, { recursive: true });
}
