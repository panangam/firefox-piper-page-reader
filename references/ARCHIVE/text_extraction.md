# Web Page Text Span Extraction — V1 Spec

## Goal

Implement a first-version text extraction module for the Firefox screen reader extension.

The module should extract readable text from the current web page in document order and keep enough DOM-linked metadata to support:

1. passing text to TTS,
2. highlighting the current sentence or word later,
3. mapping a user click back to the corresponding extracted text span later.

This version does **not** try to identify the main article/body content. It extracts from the whole document once and stores the result in memory.

## Non-goals for V1

Do not implement:

* main-content detection,
* ARIA landmark ranking,
* Readability-style extraction,
* dynamic page updates,
* mutation observers,
* iframe traversal,
* shadow DOM traversal,
* fallback extraction strategies,
* persistent serialization of DOM anchors.

V1 is a static snapshot of the current `document.body`.

## High-level approach

Use a `TreeWalker` over `document.body` to collect visible, human-readable `Text` nodes in DOM order.

For every accepted text node, store:

* the original `Text` node reference,
* the readable text content,
* the text-node start and end offsets,
* the extracted span’s position in the global readable buffer,
* enough indexing information to map from DOM text node + offset back to the extracted span.

The core rule is:

> Never collapse the page to plain text without preserving a source map back to original DOM `Text` nodes.

## Core browser APIs

Use these modern browser APIs:

* `document.createTreeWalker(...)`
* `NodeFilter.SHOW_TEXT`
* `Range`
* `Range.getClientRects()`
* `CSS.highlights`
* `Highlight`
* `document.caretPositionFromPoint(...)`
* `getComputedStyle(...)`

The extraction module itself only needs the first four APIs. `CSS.highlights` and `caretPositionFromPoint` are later consumers of the extracted span data.

## Data model

### `ExtractedDocument`

```ts
export interface ExtractedDocument {
  root: Element
  text: string

  spans: TextSpan[]
  bufferRuns: BufferRun[]

  /**
   * Maps original DOM Text nodes to extracted span ids.
   *
   * WeakMap is used because DOM nodes are live objects and should not be
   * artificially kept alive after the extraction model is discarded.
   */
  nodeToSpanIds: WeakMap<Text, number[]>
}
```

### `TextSpan`

A `TextSpan` represents one accepted DOM text-node range.

For V1, each accepted text node becomes one span covering the whole readable portion of that node.

```ts
export interface TextSpan {
  id: number

  /**
   * The original DOM Text node.
   */
  node: Text

  /**
   * Parent element at extraction time.
   * Useful for debugging and later block-level heuristics.
   */
  parentElement: Element | null

  /**
   * Original text from the DOM node.
   */
  sourceText: string

  /**
   * Text included in the global readable buffer.
   *
   * For V1, this can be the trimmed or lightly-normalized version of sourceText,
   * but offsets must still map back to the source node.
   */
  text: string

  /**
   * Offsets into node.data.
   *
   * These use JavaScript string offsets, which are UTF-16 code unit offsets.
   * DOM Range APIs use the same offset convention.
   */
  nodeStartOffset: number
  nodeEndOffset: number

  /**
   * Offsets into ExtractedDocument.text.
   */
  bufferStartOffset: number
  bufferEndOffset: number
}
```

### `BufferRun`

The global readable text may include artificial separators between text spans, such as spaces or paragraph breaks. These separators do not correspond to DOM nodes.

```ts
export type BufferRun = TextBufferRun | SeparatorBufferRun

export interface TextBufferRun {
  kind: "text"
  spanId: number
  node: Text

  nodeStartOffset: number
  nodeEndOffset: number

  bufferStartOffset: number
  bufferEndOffset: number
}

export interface SeparatorBufferRun {
  kind: "separator"

  text: string

  bufferStartOffset: number
  bufferEndOffset: number
}
```

## Extraction algorithm

### Input

```ts
extractDocumentText(root: Element = document.body): ExtractedDocument
```

### Step 1: Create a text-node walker

```ts
const walker = document.createTreeWalker(
  root,
  NodeFilter.SHOW_TEXT,
  {
    acceptNode(node) {
      return shouldAcceptTextNode(node as Text)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT
    },
  }
)
```

### Step 2: Accept only readable text nodes

A text node should be accepted when all of these are true:

1. The text contains at least one non-whitespace character.
2. The text node is connected to the document.
3. The text node has an element parent.
4. The parent is not inside a rejected element.
5. The parent is visible.
6. A `Range` around the text node produces at least one client rect.

Suggested rejected ancestors:

```ts
const REJECT_SELECTOR = [
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "canvas",
  "audio",
  "video",
  "[hidden]",
  "[aria-hidden='true']",
  "[inert]",
].join(",")
```

V1 should **not** reject `nav`, `header`, `footer`, `aside`, links, or buttons. That would become content classification, which is out of scope for this version.

### Step 3: Visibility check

Use both CSS checks and range geometry.

```ts
function isVisibleElement(el: Element): boolean {
  const style = getComputedStyle(el)

  if (style.display === "none") return false
  if (style.visibility === "hidden") return false
  if (style.visibility === "collapse") return false
  if (style.opacity === "0") return false

  return true
}
```

Then verify the actual text node has layout boxes:

```ts
function textNodeHasClientRects(node: Text): boolean {
  const range = document.createRange()
  range.selectNodeContents(node)

  const hasRects = range.getClientRects().length > 0

  range.detach?.()

  return hasRects
}
```

This avoids reading text that exists in the DOM but is not visibly laid out.

### Step 4: Create spans in DOM order

For every accepted text node:

1. Read `node.data`.
2. Trim leading and trailing whitespace for the spoken span.
3. Compute the corresponding source offsets in the original text node.
4. Create a `TextSpan`.
5. Append it to `spans`.
6. Register it in `nodeToSpanIds`.

Example offset handling:

```ts
function getTrimmedOffsets(text: string): {
  trimmedText: string
  startOffset: number
  endOffset: number
} | null {
  const match = /\S(?:[\s\S]*\S)?/.exec(text)
  if (!match) return null

  const startOffset = match.index
  const trimmedText = match[0]
  const endOffset = startOffset + trimmedText.length

  return { trimmedText, startOffset, endOffset }
}
```

### Step 5: Build the global readable buffer

As spans are added, append their text into `ExtractedDocument.text`.

Between spans, insert a separator.

V1 separator policy:

* insert `" "` between ordinary adjacent spans,
* avoid duplicate whitespace when the previous buffer already ends with whitespace,
* avoid adding a space before punctuation-like text.

Simple version:

```ts
function chooseSeparator(previous: TextSpan | null, next: TextSpan): string {
  if (!previous) return ""

  if (!previous.text) return ""
  if (!next.text) return ""

  if (/\s$/.test(previous.text)) return ""
  if (/^[,.;:!?)]/.test(next.text)) return ""

  return " "
}
```

Each inserted separator becomes a `SeparatorBufferRun`.

Each span’s text becomes a `TextBufferRun`.

## Mapping buffer ranges back to DOM ranges

Later sentence and word segmentation will happen over `ExtractedDocument.text`.

Given a buffer range:

```ts
interface BufferRange {
  startOffset: number
  endOffset: number
}
```

Convert it back to DOM-backed range parts:

```ts
export interface DomRangePart {
  node: Text
  nodeStartOffset: number
  nodeEndOffset: number
}
```

Algorithm:

```ts
function bufferRangeToDomParts(
  extracted: ExtractedDocument,
  startOffset: number,
  endOffset: number
): DomRangePart[] {
  const parts: DomRangePart[] = []

  for (const run of extracted.bufferRuns) {
    if (run.kind !== "text") continue

    const overlaps =
      run.bufferEndOffset > startOffset &&
      run.bufferStartOffset < endOffset

    if (!overlaps) continue

    const overlapStart = Math.max(startOffset, run.bufferStartOffset)
    const overlapEnd = Math.min(endOffset, run.bufferEndOffset)

    const nodeStartOffset =
      run.nodeStartOffset + (overlapStart - run.bufferStartOffset)

    const nodeEndOffset =
      run.nodeStartOffset + (overlapEnd - run.bufferStartOffset)

    if (nodeStartOffset < nodeEndOffset) {
      parts.push({
        node: run.node,
        nodeStartOffset,
        nodeEndOffset,
      })
    }
  }

  return parts
}
```

Artificial separator runs are ignored because they have no DOM source.

## Creating highlight ranges later

A sentence or word may cross multiple text nodes, so highlighting should support multiple ranges.

```ts
function domPartsToRanges(parts: DomRangePart): Range[] {
  return parts.map(part => {
    const range = document.createRange()
    range.setStart(part.node, part.nodeStartOffset)
    range.setEnd(part.node, part.nodeEndOffset)
    return range
  })
}
```

The highlighting module can then create named highlights:

```ts
CSS.highlights.set(
  "screen-reader-current-sentence",
  new Highlight(...sentenceRanges)
)

CSS.highlights.set(
  "screen-reader-current-word",
  new Highlight(...wordRanges)
)
```

CSS:

```css
::highlight(screen-reader-current-sentence) {
  background: rgba(255, 230, 120, 0.45);
}

::highlight(screen-reader-current-word) {
  background: rgba(255, 170, 80, 0.65);
}
```

## Mapping clicks back to spans later

Click handling should use browser caret hit testing.

```ts
const pos = document.caretPositionFromPoint(event.clientX, event.clientY)
```

This gives:

```ts
pos.offsetNode
pos.offset
```

The click-mapping module should:

1. Check whether `offsetNode` is a `Text` node.
2. Look up that node in `ExtractedDocument.nodeToSpanIds`.
3. Find the span whose `nodeStartOffset <= offset <= nodeEndOffset`.
4. Use that span id to find the nearest sentence or reading unit.

Suggested helper:

```ts
function findSpanAtDomPosition(
  extracted: ExtractedDocument,
  node: Node,
  offset: number
): TextSpan | null {
  if (node.nodeType !== Node.TEXT_NODE) return null

  const textNode = node as Text
  const spanIds = extracted.nodeToSpanIds.get(textNode)
  if (!spanIds) return null

  for (const spanId of spanIds) {
    const span = extracted.spans[spanId]

    if (
      offset >= span.nodeStartOffset &&
      offset <= span.nodeEndOffset
    ) {
      return span
    }
  }

  return null
}
```

For V1, clicking exactly on artificial whitespace between spans does not need special handling.

## Offset convention

All offsets use JavaScript string offsets.

That means offsets count UTF-16 code units, not Unicode code points and not user-perceived characters.

This matches the offset convention used by:

* `Text.data`,
* `Range.setStart(...)`,
* `Range.setEnd(...)`,
* `CaretPosition.offset`,
* `Intl.Segmenter` indices.

Do not convert offsets to byte indices or Unicode code point indices.

## Expected module shape

Suggested file:

```txt
src/content/textExtraction.ts
```

Suggested exports:

```ts
export interface ExtractedDocument
export interface TextSpan
export type BufferRun
export interface DomRangePart

export function extractDocumentText(root?: Element): ExtractedDocument

export function bufferRangeToDomParts(
  extracted: ExtractedDocument,
  startOffset: number,
  endOffset: number
): DomRangePart[]

export function domPartsToRanges(parts: DomRangePart[]): Range[]

export function findSpanAtDomPosition(
  extracted: ExtractedDocument,
  node: Node,
  offset: number
): TextSpan | null
```

## Implementation notes

### Do not use `document.body.innerText` as the extractor

`innerText` gives useful readable text, but it loses the DOM text-node anchors needed for highlighting and click mapping.

It can be useful for debugging, but it should not be the source of truth.

### Do not mutate the page during extraction

The extractor should not wrap text nodes, insert spans, or alter layout.

Highlighting should be handled later through the CSS Custom Highlight API.

### Keep DOM references in memory only

`Text` node references cannot be serialized safely.

The extracted document model is a live in-memory snapshot. If the page changes, V1 can discard the model and rebuild it manually.

### Keep extraction separate from segmentation

This module extracts ordered DOM-backed text spans.

Sentence and word segmentation should be a separate module that consumes:

```ts
ExtractedDocument.text
```

and produces buffer ranges, which are then mapped back through:

```ts
bufferRangeToDomParts(...)
```

## Basic tests

Create small fixture pages and verify the extracted model.

### 1. Plain paragraph

```html
<p>Hello world. This is readable.</p>
```

Expected:

* one or more accepted text spans,
* global text contains `Hello world. This is readable.`,
* span maps back to the original text node.

### 2. Inline split sentence

```html
<p>Hello <em>beautiful</em> world.</p>
```

Expected:

* multiple spans,
* global text reads naturally,
* a buffer range covering the whole sentence maps to multiple DOM range parts.

### 3. Hidden text

```html
<p>Hello <span hidden>secret</span> world.</p>
```

Expected:

* `secret` is not extracted.

### 4. ARIA-hidden text

```html
<p>Hello <span aria-hidden="true">secret</span> world.</p>
```

Expected:

* `secret` is not extracted.

### 5. Script/style/template text

```html
<script>not read</script>
<style>.x { color: red }</style>
<template>not read</template>
<p>Read this.</p>
```

Expected:

* only `Read this.` is extracted.

### 6. Click mapping

Given a click/caret position inside an extracted text node:

* `findSpanAtDomPosition(...)` returns the matching span,
* the returned span has the correct buffer offsets.

### 7. Highlight range construction

Given a buffer range inside extracted text:

* `bufferRangeToDomParts(...)` returns valid DOM parts,
* `domPartsToRanges(...)` creates valid `Range` objects,
* applying a CSS highlight visually highlights the expected text.

## V1 acceptance criteria

The first version is done when:

1. The extension can extract all visible readable text from `document.body` in DOM order.
2. Every extracted text span stores its original DOM `Text` node and offsets.
3. A global readable text buffer is available for TTS/segmentation.
4. Buffer ranges can be mapped back to DOM text ranges.
5. DOM click positions can be mapped back to extracted spans.
6. CSS Custom Highlight ranges can be created without mutating the page.
