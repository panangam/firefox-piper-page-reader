# Reference index for Codex

Main WebExtension references:

- `references/mdn-webextensions-examples/beastify`
  - MV3 action popup
  - programmatic content-script injection
  - popup/content-script messaging
  - packaged web-accessible resources

- `references/mdn-webextensions-examples/apply-css`
  - CSS injection/removal pattern
  - legacy MV2; adapt concept to MV3 `scripting.insertCSS`

- `references/mdn-webextensions-examples/selection-to-clipboard`
  - declarative content script attached to pages
  - text selection/document interaction

- `references/mdn-webextensions-examples/commands`
  - keyboard shortcuts
  - options page for shortcut editing
  - legacy MV2; adapt concept to MV3

- `references/mdn-webextensions-examples/annotate-page`
  - sidebar UI
  - per-page storage/state
  - keyboard shortcut to open sidebar

- `references/mdn-webextensions-examples/permissions`
  - optional permission request flow

- `references/mdn-webextensions-examples/content-script-register`
  - runtime content-script registration

- `references/mdn-webextensions-examples/webpack-modules`
  - bundling npm/local modules into extension code

- `references/mdn-webextensions-examples/store-collected-images`
  - IndexedDB/blob storage pattern for large local assets

- `references/mdn-webextensions-examples/native-messaging`
  - fallback only: local native Piper process

WASM references:

- `references/mdn-webassembly-examples/js-api-examples`
- `references/mdn-webassembly-examples/wasm-sobel`
- MDN CSP notes: extension pages need explicit WASM allowance via `wasm-unsafe-eval`.
