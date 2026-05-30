# Piper Voice Model

Download these two files manually and place them in this directory:

- `en_US-ryan-medium.onnx`
- `en_US-ryan-medium.onnx.json`

Source URLs:

- `https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/en_US-ryan-medium.onnx`
- `https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json`

The popup is currently hardcoded for this single-speaker voice.

Run `pnpm build` after changing model files so the generated `build/`
directory receives a fresh copy.
