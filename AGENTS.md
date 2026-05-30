Treat `references/` as read-only. Do not modify these examples directly.

Main WebExtension references: described in `references/extension_examples.md`.

Implementation preference:

- Build the actual extension in `extension/` or `src/`, not inside `references/`.
- Prefer MV3.
- Prefer custom content-script DOM highlighting over Firefox find/highlight APIs.
- Run Piper/WASM in an extension-owned context or Worker when possible, not in the web page context.
- use `pnpm` for package management and testing
