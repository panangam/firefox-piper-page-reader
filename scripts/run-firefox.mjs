import { spawn } from "node:child_process";

const sourceDir = new URL("../build/", import.meta.url).pathname;
const reloadMarker = new URL("../build/.web-ext-reload", import.meta.url)
  .pathname;
const startUrls = [
  new URL(
    "../tests/fixtures/text-extraction/css-custom-highlight-api-mdn.html",
    import.meta.url,
  ).href,
  new URL(
    "../tests/fixtures/text-extraction/screen-reader-basic-website-testing.html",
    import.meta.url,
  ).href,
];

const args = [
  "exec",
  "web-ext",
  "run",
  "--source-dir",
  sourceDir,
  "--watch-file",
  reloadMarker,
  "--ignore-files",
  "vendor/piper/models/en_US-ryan-high.onnx",
  "--pref",
  "media.autoplay.default=0",
  "--pref",
  "media.autoplay.blocking_policy=0",
];

for (const startUrl of startUrls) {
  args.push("--start-url", startUrl);
}

const child = spawn("pnpm", args, {
  stdio: "inherit",
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 0);
});
