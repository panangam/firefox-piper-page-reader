# Firefox Screen Reader Extension

This project is a Firefox extension that reads web pages aloud using high-quality local text-to-speech, while visually highlighting the current sentence and word on the page. The goal is to make web text easier to follow, navigate, and resume from arbitrary points on the page.

The extension should eventually support:

* reading page text aloud with Piper-quality speech synthesis
* highlighting the current sentence and word as speech progresses
* starting playback from text clicked on the page
* navigating between sentences, paragraphs, or readable sections
* applying page-level CSS highlights without permanently modifying page content
* optionally displaying simple playback/navigation controls

The first version should prioritize correctness and modularity over polish. Each major piece should be developable and testable on its own.

## Components

### 1. Piper Text-to-Speech Engine

Responsible for converting text into audio using Piper running in the browser, ideally through WebAssembly.

This component should expose a small interface such as:

```ts
speak(text: string): Promise<AudioResult>
stop(): void
pause(): void
resume(): void
```

It should be developed independently from page extraction and highlighting. Early versions can use a mock TTS engine or browser speech synthesis while the Piper/WASM integration is being built.

Key concerns:

* loading the WASM module
* loading or selecting voice/model files
* producing playable audio
* supporting cancellation
* eventually exposing timing information if available

### 2. Web Page Text Extraction and Ordering

Responsible for finding readable text on the current web page and converting it into an ordered reading model.

This component should inspect the DOM and produce structured readable units, such as:

```ts
PageText {
  blocks: TextBlock[]
}

TextBlock {
  element: Element
  text: string
  sentences: Sentence[]
}
```

It should handle basic page structure first: headings, paragraphs, list items, article text, and visible text nodes.

Key concerns:

* ignoring hidden or irrelevant text
* preserving visual/document reading order
* mapping extracted text back to DOM ranges
* avoiding navigation bars, buttons, ads, and repeated boilerplate where possible

### 3. Text Processing: Chunking into Sentences and Words

Responsible for turning extracted text into speech-friendly and highlight-friendly chunks.

This component should split text into:

* readable blocks
* sentences
* words or word-like tokens

Each chunk should preserve enough position information to map back to the original DOM text.

Key concerns:

* sentence segmentation
* word tokenization
* whitespace normalization
* punctuation handling
* keeping original DOM offsets for highlighting

This should be testable without Firefox by running it on plain strings and expected outputs.

### 4. Click Text on Page to Start Reading

Responsible for letting the user click text on the page and begin reading from that location.

This component should determine which readable sentence or word corresponds to the clicked location, then start the reading pipeline from there.

Key concerns:

* hit-testing clicked text
* mapping click position to a DOM text range
* finding the nearest extracted sentence
* handling clicks on nested inline elements
* ignoring clicks on controls, links, form fields, or extension UI

A first version can start from the nearest sentence inside the clicked paragraph.

### 5. Highlight Styling Synced to TTS

Responsible for visually marking the current sentence and word during playback.

This component should apply CSS-based highlights to page text while speech is playing.

The initial implementation can support sentence-level highlighting only. Word-level highlighting can be added later if timing data is available or estimated.

Key concerns:

* applying highlight styles without damaging the page DOM
* clearing old highlights reliably
* handling text split across multiple DOM nodes
* syncing highlight updates with playback
* distinguishing sentence highlight from word highlight

Possible strategies include wrapping text ranges, using CSS classes, or using overlay/highlight APIs where practical.

### 6. Navigation and Controls

Responsible for user-facing playback controls.

This is lower priority than the reading/highlighting pipeline. Early controls can live in the extension popup or keyboard shortcuts.

Useful actions:

* play from current position
* pause/resume
* stop
* next sentence
* previous sentence
* read from clicked text
* enable/disable on current page

A sidebar or floating control panel can be added later.

## Design Principle

Each component should have a narrow interface and be testable independently. The extension should not require Piper to work before text extraction, highlighting, and navigation can be prototyped.

## Development

This project uses `pnpm` and TypeScript for extension development.

```sh
pnpm install
pnpm build
```

Authored extension code lives in `src/`. Third-party Piper and ONNX runtime
assets live in `src/public/vendor/piper/` and are copied by Vite to
`build/vendor/piper/`. The generated Firefox-loadable extension is
written to `build/`, then loaded from `build/manifest.json` in
`about:debugging#/runtime/this-firefox`.

The text extraction module is authored in `src/content/textExtraction.ts` and
is independent of the Piper TTS path. After `pnpm build`, open
`build/validation/text-extraction.html` in a browser to run its fixture checks.

Highlighting and reading-plan code is split across
`src/content/textSegmentation.ts`, `src/content/highlighting.ts`,
`src/content/piperClient.ts`, and `src/content/readingController.ts`. After
`pnpm build`, open `build/validation/highlighting.html` in Firefox to validate
sentence/word segmentation, CSS Custom Highlight registration, approximate word
timing helpers, duplicate sentence IDs, and highlight cleanup.
