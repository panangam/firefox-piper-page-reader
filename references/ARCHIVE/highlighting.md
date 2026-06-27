# Sentence and Word Highlighting — V1 Spec

## Goal

Implement highlighting for the Firefox screen reader extension using the CSS Custom Highlight API.

V1 should support:

1. highlighting the current sentence being read,
2. highlighting the current word being read,
3. partitioning the extracted document text into sentences up front,
4. sending each sentence to the Piper TTS worker as a separate synthesis request,
5. buffering synthesized sentence audio ahead of playback,
6. optionally highlighting sentences whose audio has already been generated, for debugging.

This module builds on the text extraction module, which provides:

```ts
ExtractedDocument.text
ExtractedDocument.spans
ExtractedDocument.bufferRuns
bufferRangeToDomParts(...)
domPartsToRanges(...)
```

The highlighting module should not re-extract text from the DOM.

## Non-goals for V1

Do not implement:

* fallback highlighting through wrapper spans,
* mutation observers,
* dynamic re-extraction,
* phoneme-to-word alignment,
* exact word timing,
* paragraph-level reading,
* scroll-following,
* selection preservation,
* iframe or shadow DOM highlighting.

V1 should assume the page is static after extraction.

## High-level architecture

Use three separate stages:

```txt
Text extraction
  -> produces ExtractedDocument

Text segmentation
  -> produces ReadingPlan with sentences and words

Reading controller
  -> sends sentence text to Piper
  -> buffers audio
  -> plays audio sentence by sentence
  -> updates sentence and word highlights
```

Do sentence and word segmentation up front. This makes the reading plan inspectable and easier to debug.

## Module layout

Suggested files:

```txt
src/content/textExtraction.ts
src/content/textSegmentation.ts
src/content/highlighting.ts
src/content/readingController.ts
src/content/piperClient.ts
```

Responsibilities:

```txt
textExtraction.ts
  Extract visible text nodes and DOM-backed buffer runs.

textSegmentation.ts
  Partition ExtractedDocument.text into sentences and words.

highlighting.ts
  Own CSS Custom Highlight names and update Highlight objects.

piperClient.ts
  Wrap the Piper worker request/response protocol.

readingController.ts
  Coordinate segmentation, TTS buffering, audio playback, and highlight sync.
```

## Highlight sets

V1 has two primary highlight sets:

```txt
screen-reader-current-sentence
screen-reader-current-word
```

There is also one optional debug highlight set:

```txt
screen-reader-buffered-sentence
```

The debug set highlights sentences whose audio has already been generated but has not yet been played.

## CSS

Inject one style element from the content script.

```ts
const HIGHLIGHT_STYLE_ID = "screen-reader-highlight-style"

export function installHighlightStyles(): void {
  if (document.getElementById(HIGHLIGHT_STYLE_ID)) return

  const style = document.createElement("style")
  style.id = HIGHLIGHT_STYLE_ID
  style.textContent = `
    ::highlight(screen-reader-buffered-sentence) {
      background-color: rgba(120, 180, 255, 0.22);
    }

    ::highlight(screen-reader-current-sentence) {
      background-color: rgba(255, 230, 120, 0.45);
    }

    ::highlight(screen-reader-current-word) {
      background-color: rgba(255, 170, 80, 0.75);
    }
  `

  document.documentElement.appendChild(style)
}
```

The current word highlight intentionally has a stronger background than the sentence highlight.

Buffered sentence highlighting should be visually weaker than the current sentence highlight.

## Text segmentation

Segmentation should be separate from extraction.

Extraction answers:

```txt
What text exists, in what DOM order, and where is it in the DOM?
```

Segmentation answers:

```txt
Which ranges of the extracted text are sentences and words?
```

Suggested file:

```txt
src/content/textSegmentation.ts
```

## Data model

### `ReadingPlan`

```ts
export interface ReadingPlan {
  extracted: ExtractedDocument
  locale: string

  sentences: SentenceUnit[]

  /**
   * Maps sentence ids to sentence units.
   */
  sentenceById: Map<number, SentenceUnit>
}
```

### `SentenceUnit`

```ts
export interface SentenceUnit {
  id: number

  /**
   * Text sent to Piper.
   */
  text: string

  /**
   * Offsets into ExtractedDocument.text.
   */
  bufferStartOffset: number
  bufferEndOffset: number

  /**
   * DOM-backed range parts for this sentence.
   */
  domParts: DomRangePart[]

  /**
   * Word-like segments inside this sentence.
   */
  words: WordUnit[]
}
```

### `WordUnit`

```ts
export interface WordUnit {
  id: number
  sentenceId: number

  text: string

  /**
   * Offsets into ExtractedDocument.text.
   */
  bufferStartOffset: number
  bufferEndOffset: number

  /**
   * Offsets relative to the sentence text sent to Piper.
   */
  sentenceStartOffset: number
  sentenceEndOffset: number

  domParts: DomRangePart[]
}
```

## Building the reading plan

Use `Intl.Segmenter` up front.

```ts
export function buildReadingPlan(
  extracted: ExtractedDocument,
  locale: string = navigator.language,
): ReadingPlan {
  const sentenceSegmenter = new Intl.Segmenter(locale, {
    granularity: "sentence",
  })

  const wordSegmenter = new Intl.Segmenter(locale, {
    granularity: "word",
  })

  const sentences: SentenceUnit[] = []

  for (const segment of sentenceSegmenter.segment(extracted.text)) {
    const rawStart = segment.index
    const rawEnd = rawStart + segment.segment.length

    const trimmed = trimBufferRange(extracted.text, rawStart, rawEnd)
    if (!trimmed) continue

    const sentenceId = sentences.length
    const sentenceText = extracted.text.slice(trimmed.start, trimmed.end)

    const words = buildWordsForSentence({
      extracted,
      wordSegmenter,
      sentenceId,
      sentenceText,
      sentenceStartOffset: trimmed.start,
    })

    sentences.push({
      id: sentenceId,
      text: sentenceText,
      bufferStartOffset: trimmed.start,
      bufferEndOffset: trimmed.end,
      domParts: bufferRangeToDomParts(extracted, trimmed.start, trimmed.end),
      words,
    })
  }

  return {
    extracted,
    locale,
    sentences,
    sentenceById: new Map(sentences.map(sentence => [sentence.id, sentence])),
  }
}
```

### Trim helper

```ts
function trimBufferRange(
  text: string,
  start: number,
  end: number,
): { start: number; end: number } | null {
  while (start < end && /\s/.test(text[start])) start++
  while (end > start && /\s/.test(text[end - 1])) end--

  if (start >= end) return null

  return { start, end }
}
```

### Word segmentation

Only `isWordLike` segments should become word highlights.

Punctuation and whitespace should not become separate word highlights.

```ts
function buildWordsForSentence(args: {
  extracted: ExtractedDocument
  wordSegmenter: Intl.Segmenter
  sentenceId: number
  sentenceText: string
  sentenceStartOffset: number
}): WordUnit[] {
  const {
    extracted,
    wordSegmenter,
    sentenceId,
    sentenceText,
    sentenceStartOffset,
  } = args

  const words: WordUnit[] = []

  for (const segment of wordSegmenter.segment(sentenceText)) {
    if (!segment.isWordLike) continue

    const sentenceLocalStart = segment.index
    const sentenceLocalEnd = sentenceLocalStart + segment.segment.length

    const bufferStart = sentenceStartOffset + sentenceLocalStart
    const bufferEnd = sentenceStartOffset + sentenceLocalEnd

    words.push({
      id: words.length,
      sentenceId,
      text: segment.segment,
      bufferStartOffset: bufferStart,
      bufferEndOffset: bufferEnd,
      sentenceStartOffset: sentenceLocalStart,
      sentenceEndOffset: sentenceLocalEnd,
      domParts: bufferRangeToDomParts(extracted, bufferStart, bufferEnd),
    })
  }

  return words
}
```

## Highlight manager

Suggested file:

```txt
src/content/highlighting.ts
```

## Highlight names

```ts
const CURRENT_SENTENCE_HIGHLIGHT = "screen-reader-current-sentence"
const CURRENT_WORD_HIGHLIGHT = "screen-reader-current-word"
const BUFFERED_SENTENCE_HIGHLIGHT = "screen-reader-buffered-sentence"
```

## Public API

```ts
export interface HighlightManager {
  setCurrentSentence(sentence: SentenceUnit | null): void
  setCurrentWord(word: WordUnit | null): void
  setBufferedSentences(sentences: SentenceUnit[]): void
  clearBufferedSentences(): void
  clearCurrent(): void
  clearAll(): void
}
```

## Implementation

```ts
export function createHighlightManager(): HighlightManager {
  installHighlightStyles()

  return {
    setCurrentSentence(sentence) {
      setHighlightFromDomParts(
        CURRENT_SENTENCE_HIGHLIGHT,
        sentence ? sentence.domParts : [],
      )
    },

    setCurrentWord(word) {
      setHighlightFromDomParts(
        CURRENT_WORD_HIGHLIGHT,
        word ? word.domParts : [],
      )
    },

    setBufferedSentences(sentences) {
      const parts = sentences.flatMap(sentence => sentence.domParts)
      setHighlightFromDomParts(BUFFERED_SENTENCE_HIGHLIGHT, parts)
    },

    clearBufferedSentences() {
      CSS.highlights.delete(BUFFERED_SENTENCE_HIGHLIGHT)
    },

    clearCurrent() {
      CSS.highlights.delete(CURRENT_SENTENCE_HIGHLIGHT)
      CSS.highlights.delete(CURRENT_WORD_HIGHLIGHT)
    },

    clearAll() {
      CSS.highlights.delete(CURRENT_SENTENCE_HIGHLIGHT)
      CSS.highlights.delete(CURRENT_WORD_HIGHLIGHT)
      CSS.highlights.delete(BUFFERED_SENTENCE_HIGHLIGHT)
    },
  }
}
```

Helper:

```ts
function setHighlightFromDomParts(
  name: string,
  parts: DomRangePart[],
): void {
  if (!parts.length) {
    CSS.highlights.delete(name)
    return
  }

  const ranges = domPartsToRanges(parts)
  CSS.highlights.set(name, new Highlight(...ranges))
}
```

Do not mutate the page DOM. Do not wrap text in `<span>` elements.

## Piper worker integration

The current Piper worker already supports the shape needed for sentence-by-sentence synthesis.

Use one worker request per sentence:

```ts
type SentenceSynthesisRequest = {
  kind: "synthesize"
  requestId: number
  input: string
  speakerId: number | null
} & PiperUrls
```

The reading controller should assign a unique `requestId` for each sentence request.

Do not match returned audio to sentences by text. Duplicate sentences can exist. Always use `requestId`.

## Piper client wrapper

Suggested file:

```txt
src/content/piperClient.ts
```

### Data model

```ts
export interface PiperSentenceOutput {
  requestId: number
  sentenceId: number

  input: string

  file: Blob
  objectUrl: string

  durationMs: number

  phonemes: Array<string | undefined>
  phonemeIds: number[]
}
```

### Client state

```ts
export interface PiperClient {
  warmup(): void

  synthesizeSentence(sentence: SentenceUnit): void

  onOutput(callback: (output: PiperSentenceOutput) => void): void
  onError(callback: (error: PiperError) => void): void
  onProgress(callback: (progress: PiperProgress) => void): void
}
```

### Request bookkeeping

```ts
const requestIdToSentenceId = new Map<number, number>()
let nextRequestId = 1
```

When sending a sentence:

```ts
function synthesizeSentence(sentence: SentenceUnit): void {
  const requestId = nextRequestId++
  requestIdToSentenceId.set(requestId, sentence.id)

  worker.postMessage({
    kind: "synthesize",
    requestId,
    input: sentence.text,
    speakerId,
    ...piperUrls,
  })
}
```

When receiving output:

```ts
if (message.kind === "output") {
  const sentenceId = requestIdToSentenceId.get(message.requestId)
  if (sentenceId === undefined) return

  requestIdToSentenceId.delete(message.requestId)

  const output: PiperSentenceOutput = {
    requestId: message.requestId,
    sentenceId,
    input: message.input,
    file: message.file,
    objectUrl: URL.createObjectURL(message.file),
    durationMs: message.duration,
    phonemes: message.phonemes,
    phonemeIds: message.phonemeIds,
  }

  emitOutput(output)
}
```

## Reading controller

Suggested file:

```txt
src/content/readingController.ts
```

The reading controller owns:

1. reading position,
2. audio buffering,
3. playback,
4. current sentence highlight,
5. current word highlight,
6. optional buffered sentence debug highlight.

## Sentence audio state

```ts
export type SentenceAudioState =
  | "idle"
  | "requested"
  | "ready"
  | "playing"
  | "played"
  | "error"
```

```ts
export interface SentencePlaybackState {
  sentenceId: number
  audioState: SentenceAudioState

  output?: PiperSentenceOutput
  wordTimings?: WordTiming[]
  error?: string
}
```

## Word timing model

The current worker returns total audio duration for the sentence, but not word timestamps.

For V1, word highlighting should use approximate timing.

Sentence highlighting is exact at sentence audio boundaries. Word highlighting is approximate within the sentence.

```ts
export interface WordTiming {
  word: WordUnit

  /**
   * Milliseconds relative to the start of the sentence audio.
   */
  startMs: number
  endMs: number
}
```

### Approximate word timing

Use a simple weighted distribution across the sentence duration.

```ts
function buildApproximateWordTimings(
  sentence: SentenceUnit,
  durationMs: number,
): WordTiming[] {
  const words = sentence.words
  if (!words.length) return []

  const weights = words.map(word => wordTimingWeight(word.text))
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)

  let cursor = 0

  return words.map((word, index) => {
    const startRatio = cursor / totalWeight
    cursor += weights[index]
    const endRatio = cursor / totalWeight

    return {
      word,
      startMs: startRatio * durationMs,
      endMs: endRatio * durationMs,
    }
  })
}

function wordTimingWeight(text: string): number {
  const compact = text.replace(/\s+/g, "")
  return Math.max(1, compact.length)
}
```

This is intentionally simple. Later versions can replace this with phoneme, duration, or forced-alignment based timing without changing the highlight API.

## Buffering policy

Use a small sentence lookahead.

```ts
const SENTENCE_LOOKAHEAD = 3
```

At any point, the controller should try to keep the next few sentences requested or ready.

```ts
function requestLookaheadAudio(): void {
  for (
    let sentenceId = currentSentenceId;
    sentenceId < currentSentenceId + SENTENCE_LOOKAHEAD;
    sentenceId++
  ) {
    requestAudioIfNeeded(sentenceId)
  }
}
```

`requestAudioIfNeeded` should only synthesize sentences in `"idle"` state.

```ts
function requestAudioIfNeeded(sentenceId: number): void {
  const state = playbackStates.get(sentenceId)
  if (!state) return

  if (state.audioState !== "idle") return

  const sentence = readingPlan.sentenceById.get(sentenceId)
  if (!sentence) return

  state.audioState = "requested"
  piperClient.synthesizeSentence(sentence)
}
```

## Buffered sentence debug highlight

Add a debug option:

```ts
export interface ReadingControllerOptions {
  debugHighlightBufferedSentences: boolean
}
```

When enabled, highlight sentences whose audio state is `"ready"`.

Do not include:

* the current playing sentence,
* already played sentences,
* requested but not ready sentences.

```ts
function updateBufferedSentenceHighlights(): void {
  if (!options.debugHighlightBufferedSentences) {
    highlightManager.clearBufferedSentences()
    return
  }

  const readySentences: SentenceUnit[] = []

  for (const state of playbackStates.values()) {
    if (state.audioState !== "ready") continue

    const sentence = readingPlan.sentenceById.get(state.sentenceId)
    if (sentence) readySentences.push(sentence)
  }

  highlightManager.setBufferedSentences(readySentences)
}
```

Call this whenever:

```txt
a sentence output arrives
a sentence starts playing
a sentence finishes playing
debugHighlightBufferedSentences changes
```

## Playback model

Use one `HTMLAudioElement`.

```ts
const audio = new Audio()
```

When a sentence is ready to play:

```ts
function playSentence(sentenceId: number): void {
  const sentence = readingPlan.sentenceById.get(sentenceId)
  const state = playbackStates.get(sentenceId)

  if (!sentence || !state?.output) return

  currentSentenceId = sentenceId
  currentWordId = null

  state.audioState = "playing"

  highlightManager.setCurrentSentence(sentence)
  highlightManager.setCurrentWord(null)

  updateBufferedSentenceHighlights()

  audio.src = state.output.objectUrl
  audio.currentTime = 0

  startWordHighlightLoop(sentence, state)

  void audio.play()
}
```

## Word highlight sync

Use `requestAnimationFrame` while audio is playing.

Do not rely on one update per word. Every animation frame should check the current playback time and decide which word should be highlighted.

```ts
let wordHighlightFrameId: number | null = null

function startWordHighlightLoop(
  sentence: SentenceUnit,
  state: SentencePlaybackState,
): void {
  stopWordHighlightLoop()

  const timings = state.wordTimings ?? []

  const tick = () => {
    if (audio.paused || audio.ended) {
      wordHighlightFrameId = null
      return
    }

    const elapsedMs = audio.currentTime * 1000
    const activeWord = findActiveWord(timings, elapsedMs)

    if (activeWord?.id !== currentWordId) {
      currentWordId = activeWord?.id ?? null
      highlightManager.setCurrentWord(activeWord ?? null)
    }

    wordHighlightFrameId = requestAnimationFrame(tick)
  }

  wordHighlightFrameId = requestAnimationFrame(tick)
}
```

Helper:

```ts
function findActiveWord(
  timings: WordTiming[],
  elapsedMs: number,
): WordUnit | null {
  for (const timing of timings) {
    if (
      elapsedMs >= timing.startMs &&
      elapsedMs < timing.endMs
    ) {
      return timing.word
    }
  }

  return null
}
```

Stop loop:

```ts
function stopWordHighlightLoop(): void {
  if (wordHighlightFrameId !== null) {
    cancelAnimationFrame(wordHighlightFrameId)
    wordHighlightFrameId = null
  }
}
```

## Handling audio events

### `ended`

When sentence audio ends:

```ts
audio.addEventListener("ended", () => {
  stopWordHighlightLoop()

  const state = playbackStates.get(currentSentenceId)
  if (state) state.audioState = "played"

  highlightManager.setCurrentWord(null)

  currentSentenceId++

  requestLookaheadAudio()
  updateBufferedSentenceHighlights()

  playWhenReady(currentSentenceId)
})
```

### `pause`

When playback pauses:

```ts
audio.addEventListener("pause", () => {
  stopWordHighlightLoop()
})
```

Do not clear the current sentence on pause. The highlighted sentence should remain visible so the user can resume from the same place.

### `play`

When playback resumes:

```ts
audio.addEventListener("play", () => {
  const sentence = readingPlan.sentenceById.get(currentSentenceId)
  const state = playbackStates.get(currentSentenceId)

  if (sentence && state) {
    startWordHighlightLoop(sentence, state)
  }
})
```

## Waiting for audio

If the next sentence is not ready yet, keep the current sentence highlight cleared or leave the completed sentence highlighted depending on UI preference.

For V1, use this behavior:

```txt
When a sentence finishes:
  clear current word
  clear current sentence
  if next sentence is ready:
    start it immediately
  else:
    show no current highlight until audio arrives
```

```ts
function playWhenReady(sentenceId: number): void {
  const state = playbackStates.get(sentenceId)
  if (!state) return

  if (state.audioState === "ready") {
    playSentence(sentenceId)
    return
  }

  highlightManager.clearCurrent()
  requestAudioIfNeeded(sentenceId)
}
```

When output later arrives for the current waiting sentence, start playback.

```ts
piperClient.onOutput(output => {
  const state = playbackStates.get(output.sentenceId)
  const sentence = readingPlan.sentenceById.get(output.sentenceId)

  if (!state || !sentence) return

  state.output = output
  state.wordTimings = buildApproximateWordTimings(
    sentence,
    output.durationMs,
  )
  state.audioState = "ready"

  updateBufferedSentenceHighlights()

  if (output.sentenceId === currentSentenceId && audio.paused) {
    playSentence(output.sentenceId)
  }

  requestLookaheadAudio()
})
```

## Initialization flow

```ts
export function startReadingFromDocument(): void {
  const extracted = extractDocumentText(document.body)
  const readingPlan = buildReadingPlan(extracted)

  const highlightManager = createHighlightManager()
  const piperClient = createPiperClient(...)
  const controller = createReadingController({
    readingPlan,
    highlightManager,
    piperClient,
    debugHighlightBufferedSentences: false,
  })

  controller.start()
}
```

Controller start:

```ts
function start(): void {
  initializePlaybackStates()

  currentSentenceId = 0

  piperClient.warmup()
  requestLookaheadAudio()
  playWhenReady(currentSentenceId)
}
```

Initialize sentence states:

```ts
function initializePlaybackStates(): void {
  for (const sentence of readingPlan.sentences) {
    playbackStates.set(sentence.id, {
      sentenceId: sentence.id,
      audioState: "idle",
    })
  }
}
```

## Debug inspection

Expose the reading plan in development builds.

```ts
Object.assign(window, {
  screenReaderDebug: {
    extracted,
    readingPlan,
    playbackStates,
    highlightManager,
    controller,
  },
})
```

Useful debugging checks:

```ts
screenReaderDebug.readingPlan.sentences.map(s => s.text)
screenReaderDebug.readingPlan.sentences[0].words.map(w => w.text)
screenReaderDebug.playbackStates
```

## Debug controls

Suggested controller methods:

```ts
export interface ReadingController {
  start(): void
  pause(): void
  resume(): void
  stop(): void

  setDebugHighlightBufferedSentences(enabled: boolean): void

  jumpToSentence(sentenceId: number): void
}
```

Debug buffered highlight toggle:

```ts
function setDebugHighlightBufferedSentences(enabled: boolean): void {
  options.debugHighlightBufferedSentences = enabled
  updateBufferedSentenceHighlights()
}
```

## Stop and cleanup

When stopping reading:

```ts
function stop(): void {
  stopWordHighlightLoop()

  audio.pause()
  audio.removeAttribute("src")
  audio.load()

  highlightManager.clearAll()

  for (const state of playbackStates.values()) {
    if (state.output?.objectUrl) {
      URL.revokeObjectURL(state.output.objectUrl)
    }
  }

  playbackStates.clear()
}
```

## Handling duplicate sentence text

Do not use sentence text as an identifier.

This can fail:

```txt
"Yes. Yes. Yes."
```

Each sentence must have a numeric `sentence.id`.

Each synthesis request must have a unique `requestId`.

The controller should map:

```txt
requestId -> sentenceId
```

## Sentence vs word highlight timing

Sentence highlighting:

```txt
Exact enough for V1.
Set when the sentence audio starts.
Clear when the sentence audio ends or reading stops.
```

Word highlighting:

```txt
Approximate in V1.
Use sentence audio duration and word-length weighting.
Update from audio.currentTime during playback.
```

Later versions can replace the word timing function without changing the rest of the highlighting module.

## Error handling

If a sentence synthesis request fails:

```ts
state.audioState = "error"
state.error = message
```

For V1, skip failed sentences and continue.

```ts
function handleSentenceError(sentenceId: number, message: string): void {
  const state = playbackStates.get(sentenceId)
  if (!state) return

  state.audioState = "error"
  state.error = message

  if (sentenceId === currentSentenceId) {
    currentSentenceId++
    playWhenReady(currentSentenceId)
  }

  updateBufferedSentenceHighlights()
}
```

## Acceptance criteria

V1 is done when:

1. The extracted document text is partitioned into sentence units up front.
2. Each sentence stores DOM-backed range parts.
3. Each sentence stores word units with DOM-backed range parts.
4. The current sentence is highlighted using the CSS Custom Highlight API.
5. The current word is highlighted using the CSS Custom Highlight API.
6. Each sentence is sent to the Piper worker as its own synthesis request.
7. Synthesized sentence audio is matched back to sentences using `requestId`.
8. The controller buffers several sentences ahead.
9. Buffered-but-unplayed sentences can be highlighted with a debug option.
10. Highlighting is cleared cleanly when playback stops.
11. The page DOM is not mutated for highlighting.
12. Duplicate sentence text does not break synthesis or playback ordering.

## Basic tests

### 1. Sentence segmentation

Input extracted text:

```txt
Hello world. This is a test.
```

Expected:

```txt
Sentence 0: Hello world.
Sentence 1: This is a test.
```

### 2. Word segmentation

Input sentence:

```txt
Hello, beautiful world.
```

Expected word units:

```txt
Hello
beautiful
world
```

Punctuation is not highlighted as a word.

### 3. Cross-node sentence highlight

DOM:

```html
<p>Hello <em>beautiful</em> world.</p>
```

Expected:

```txt
The sentence maps to multiple DOM range parts.
The current sentence highlight covers all visible sentence text.
```

### 4. Current word highlight

During sentence playback:

```txt
Only one word is highlighted at a time.
The word highlight changes as audio.currentTime advances.
```

### 5. Buffered sentence debug highlight

With lookahead set to 3:

```txt
When sentences 1 and 2 are synthesized but not yet played,
they receive the buffered sentence highlight.
When sentence 1 starts playing,
it is removed from buffered highlights and becomes the current sentence.
```

### 6. Duplicate sentence text

Input:

```txt
Yes. Yes. Yes.
```

Expected:

```txt
Each sentence has a different sentence id.
Each synthesis request has a different request id.
Returned audio is matched by request id, not by sentence text.
```

### 7. Stop cleanup

After stopping:

```txt
No current sentence highlight remains.
No current word highlight remains.
No buffered sentence highlight remains.
Audio object URLs are revoked.
```
