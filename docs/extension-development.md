# Extension Development

## Build And Run

The extension is built from `src/` with Vite and `vite-plugin-web-extension`.
Generated output is written to `build/`.

```sh
pnpm build
```

For day-to-day development:

```sh
pnpm dev
```

This command:

- runs an initial production build so `build/` exists before Firefox launches
- starts `vite build --watch`
- starts `web-ext run` against `build/`
- opens the saved HTML fixtures from `tests/fixtures/text-extraction/`
- reloads the extension when Vite finishes a bundle

Vite's WebExtension plugin is configured with `disableAutoLaunch: true`.
Firefox launching is handled by `scripts/run-firefox.mjs` instead, which keeps
`web-ext` reload behavior without relaunching Firefox for every saved file.

## Validation Pages

The build includes browser validation pages:

- `build/validation/text-extraction.html`
- `build/validation/highlighting.html`

Use these in Firefox when validating extraction, segmentation, CSS Custom
Highlight registration, duplicate sentence IDs, word timing helpers, and
highlight cleanup.

## Tests

Unit tests use Jest.

```sh
pnpm test
```

Text extraction fixture tests live in `tests/text-extraction/` and use the saved
HTML pages in `tests/fixtures/text-extraction/`.

## Piper Assets

Piper runtime assets are copied from `src/public/vendor/piper/` into
`build/vendor/piper/`.

The active voice model is `vendor/piper/models/en_US-ryan-medium.onnx`, loaded by
the background-side Piper path. Large model files are kept out of git. The
larger `en_US-ryan-high.onnx` file is ignored by the local `web-ext` launch so
Firefox development runs do not fail on extension file size checks.

## Source Responsibilities

- `src/background.ts` owns the persistent Piper worker connection and audio
  playback.
- `src/workers/piper-worker.ts` runs Piper synthesis off the extension page.
- `src/content/textExtraction.ts` extracts readable spans from the page and
  ignores default-excluded containers such as `header`.
- `src/content/textSegmentation.ts` turns extracted spans into per-span reading
  chunks.
- `src/content/highlighting.ts` owns CSS Custom Highlight ranges for active,
  buffered, debug, and first-character visualization.
- `src/content/readingController.ts` coordinates extracted chunks, buffered
  audio state, and playback state.
- `src/content/piperClient.ts` sends synthesis requests from the content script
  to the background page.
