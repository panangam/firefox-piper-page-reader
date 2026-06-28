import { writeFile } from "node:fs/promises";
import { defineConfig } from "vite";
import webExtension from "vite-plugin-web-extension";

const fixtureStartUrls = [
  new URL(
    "./tests/fixtures/text-extraction/css-custom-highlight-api-mdn.html",
    import.meta.url,
  ).href,
  new URL(
    "./tests/fixtures/text-extraction/screen-reader-basic-website-testing.html",
    import.meta.url,
  ).href,
];

export default defineConfig({
  root: "src",
  build: {
    emptyOutDir: true,
    outDir: "../build",
  },
  plugins: [
    webExtension({
      browser: "firefox",
      additionalInputs: [
        "validation/text-extraction.html",
        "validation/highlighting.html",
        "workers/piper-worker.ts",
      ],
      webExtConfig: {
        startUrl: fixtureStartUrls,
      },
      disableAutoLaunch: true,
      onBundleReady: () =>
        writeFile(
          new URL("./build/.web-ext-reload", import.meta.url),
          `${Date.now()}\n`,
        ),
    }),
  ],
});
