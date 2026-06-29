# Architecture Notes

The extension reads web pages aloud using local Piper text-to-speech while highlighting the extracted ranges on the page. The implementation should stay modular enough that extraction, chunking, highlighting, and audio playback can be tested independently.

## Piper Text-To-Speech

Piper runs in an extension-owned worker. The background page owns the worker and audio playback so model state can outlive a popup.

The TTS path should keep a small content-facing interface:

```ts
requestSentenceAudio(sentence): Promise<AudioResult>
```

Important concerns:

- loading WASM runtime assets
- loading voice model files
- producing playable audio
- buffering upcoming chunks while playback continues
- surfacing synthesis failures clearly

## Text Extraction

Text extraction inspects the current page DOM and produces ordered readable spans. Each span preserves enough DOM position data to map audio and visual state back to page ranges.

Important concerns:

- ignoring hidden or irrelevant text
- excluding page chrome such as `header` by default
- preserving document reading order
- mapping extracted text back to DOM ranges
- avoiding navigation, repeated boilerplate, ads, and controls where practical

## Segmentation

Segmentation turns extracted spans into speech-friendly chunks. Chunks are currently created per extracted span so unrelated spans are not merged into one audio request.

Important concerns:

- sentence segmentation within a span
- word or token ranges for visual timing
- whitespace normalization
- punctuation handling
- preserving original DOM offsets for highlighting

## Highlighting

Highlighting uses the CSS Custom Highlight API from the content script. The current visual states include active playback, buffered audio, debug extracted ranges, and first-character markers.

Important concerns:

- applying highlights without mutating page content
- clearing old ranges reliably
- handling text split across multiple DOM nodes
- keeping active playback visually distinct from buffered chunks
- keeping debug visualization declarative from current extraction/playback state

## Playback Coordination

The content-side reading controller owns the UI state for extracted chunks: prepared audio, active playback, and background buffering. The background page keeps the Piper worker and audio element details isolated from the content script.

Important concerns:

- synthesizing upcoming chunks before they are needed
- not merging separate extracted spans into one audio request
- updating buffered highlighting from actual audio availability
- recovering clearly when synthesis or playback fails

## User Controls

User-facing controls are intentionally secondary to the extraction and playback pipeline. Popup controls, keyboard commands, or in-page controls can call into the same reading controller actions:

- play from current position
- pause or resume
- stop
- next chunk
- previous chunk
- read from clicked text
- enable or disable debug highlighting
