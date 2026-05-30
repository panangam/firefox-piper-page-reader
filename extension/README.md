# Firefox Screen Reader Extension

This directory contains a minimal Manifest V2 Firefox extension that exercises
the Piper TTS path from a popup button. The persistent background page owns the
Piper worker and audio playback so the model can stay loaded after the popup
closes.

## Voice Model

The Piper runtime files are already vendored from `references/piper-wasm`, but
the voice model is intentionally not included. Download these files manually:

```sh
curl -L -o extension/vendor/piper/models/en_US-ryan-medium.onnx https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/en_US-ryan-medium.onnx
curl -L -o extension/vendor/piper/models/en_US-ryan-medium.onnx.json https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json
```

Then load `extension/manifest.json` as a temporary extension from
`about:debugging#/runtime/this-firefox`.
