import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import webExtension from "vite-plugin-web-extension";
import { copyBuildAssets } from "./scripts/copy-build-assets.mjs";

const copiedAssetPaths = [
  "popup/popup.html",
  "popup/popup.css",
  "validation/text-extraction.html",
  "validation/text-extraction.css",
  "validation/highlighting.html",
  "validation/highlighting.css",
];

export default defineConfig({
  root: "src",
  build: {
    emptyOutDir: false,
    outDir: "../build",
  },
  plugins: [
    webExtension({
      browser: "firefox",
      manifest: async () => {
        const manifest = JSON.parse(
          await readFile(new URL("./src/manifest.json", import.meta.url), "utf8"),
        );

        return {
          ...manifest,
          background: {
            ...manifest.background,
            scripts: ["background.ts"],
          },
          browser_action: {
            ...manifest.browser_action,
            default_popup: `public:${manifest.browser_action.default_popup}`,
          },
          content_scripts: manifest.content_scripts.map((contentScript) => ({
            ...contentScript,
            js: contentScript.js?.map((path) => `public:${path}`),
            css: contentScript.css?.map((path) => `public:${path}`),
          })),
        };
      },
      skipManifestValidation: true,
      disableAutoLaunch: true,
      watchFilePaths: copiedAssetPaths,
      onBundleReady: () => copyBuildAssets({ skipVendor: true }),
    }),
  ],
});
