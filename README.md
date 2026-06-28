# Firefox Screen Reader Extension

Firefox Screen Reader is a local-first Firefox extension that extracts readable
page text, converts each extracted span to Piper audio, and highlights reading
state directly on the page.

The current implementation is a Manifest V2 WebExtension built with Vite. The
persistent background page owns Piper/WASM and audio playback, while the content
script owns text extraction, chunking, and CSS Custom Highlight visualization.

## Development

Install dependencies:

```sh
pnpm install
```

Build the Firefox-loadable extension:

```sh
pnpm build
```

Run the extension in Firefox for development:

```sh
pnpm dev
```

`pnpm dev` builds once, starts Vite in watch mode, launches Firefox through
`web-ext`, and opens the HTML fixture pages under
`tests/fixtures/text-extraction/`. Vite writes the loadable extension to
`build/`, and `web-ext` reloads the extension when the build marker changes.

Run checks:

```sh
pnpm run typecheck
pnpm test
```

## Layout

- `src/` contains authored TypeScript and extension files.
- `src/manifest.json` is the source manifest used by the Vite WebExtension
  plugin.
- `src/content/` contains extraction, segmentation, highlighting, Piper client,
  and reading controller code.
- `src/background.ts` owns the Piper worker connection and audio playback.
- `src/workers/piper-worker.ts` contains the extension-owned Piper worker.
- `src/public/vendor/piper/` contains Piper/ONNX runtime assets and local voice
  model files copied into `build/vendor/piper/`.
- `src/validation/` contains browser validation pages copied into `build/`.
- `tests/fixtures/text-extraction/` contains saved HTML pages used by text
  extraction tests and the dev browser launch.
- `tests/text-extraction/` contains Jest fixture tests.
- `docs/` contains implementation notes and design details.
- `references/` contains read-only reference material.

## Voice Model

The Piper runtime files are vendored, but large voice model files are not
expected to be committed. The active voice is the Ryan medium model. Download it
manually into `src/public/vendor/piper/models/` when needed:

```sh
curl -L -o src/public/vendor/piper/models/en_US-ryan-medium.onnx https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/en_US-ryan-medium.onnx
curl -L -o src/public/vendor/piper/models/en_US-ryan-medium.onnx.json https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json
```

## More Documentation

- [Extension development](docs/extension-development.md)
- [Architecture notes](docs/architecture.md)
