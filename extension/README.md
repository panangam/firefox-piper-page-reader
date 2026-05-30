# Firefox Screen Reader Extension

This directory contains a minimal MV3 Firefox extension that exercises the Piper
TTS path from a popup button.

## Voice Model

The Piper runtime files are already vendored from `references/piper-wasm`, but
the voice model is intentionally not included. Download these files manually:

```sh
curl -L -o extension/vendor/piper/models/en_US-ryan-high.onnx https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/high/en_US-ryan-high.onnx
curl -L -o extension/vendor/piper/models/en_US-ryan-high.onnx.json https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/high/en_US-ryan-high.onnx.json
```

Then load `extension/manifest.json` as a temporary extension from
`about:debugging#/runtime/this-firefox`.
