import * as TextExtraction from "./textExtraction";
import * as TextSegmentation from "./textSegmentation";

export const CURRENT_SENTENCE_HIGHLIGHT = "screen-reader-current-sentence";
export const CURRENT_WORD_HIGHLIGHT = "screen-reader-current-word";
export const BUFFERED_SENTENCE_HIGHLIGHT = "screen-reader-buffered-sentence";
export const EXTRACTED_TEXT_HIGHLIGHT = "screen-reader-extracted-text";
export const EXTRACTED_TEXT_START_HIGHLIGHT =
    "screen-reader-extracted-text-start";
export const CLICKED_TEXT_SPAN_HIGHLIGHT = "screen-reader-clicked-text-span";

  const HIGHLIGHT_STYLE_ID = "screen-reader-highlight-style";

export interface HighlightManager {
    setCurrentSentence(sentence: TextSegmentation.SentenceUnit | null): void;
    setCurrentWord(word: TextSegmentation.WordUnit | null): void;
    setBufferedSentences(sentences: TextSegmentation.SentenceUnit[]): void;
    setExtractedDocument(extracted: TextExtraction.ExtractedDocument | null): void;
    setClickedSpan(
      extracted: TextExtraction.ExtractedDocument,
      span: TextExtraction.TextSpan | null,
    ): void;
    clearExtractedDocument(): void;
    clearClickedSpan(): void;
    clearBufferedSentences(): void;
    clearCurrent(): void;
    clearAll(): void;
  }

export function createHighlightManager(): HighlightManager {
    installHighlightStyles();

    return {
      setCurrentSentence(sentence) {
        setHighlightFromDomParts(
          CURRENT_SENTENCE_HIGHLIGHT,
          sentence ? sentence.domParts : [],
        );
      },

      setCurrentWord(word) {
        setHighlightFromDomParts(
          CURRENT_WORD_HIGHLIGHT,
          word ? word.domParts : [],
        );
      },

      setBufferedSentences(sentences) {
        const parts = sentences.flatMap((sentence) => sentence.domParts);
        setHighlightFromDomParts(BUFFERED_SENTENCE_HIGHLIGHT, parts);
      },

      setExtractedDocument(extracted) {
        const parts = extracted
          ? TextExtraction.bufferRangeToDomParts(extracted, 0, extracted.text.length)
          : [];
        const startParts = extracted
          ? extracted.spans.flatMap((span) =>
              TextExtraction.bufferRangeToDomParts(
                extracted,
                span.bufferStartOffset,
                span.bufferStartOffset + 1,
              ),
            )
          : [];
        setHighlightFromDomParts(EXTRACTED_TEXT_HIGHLIGHT, parts);
        setHighlightFromDomParts(EXTRACTED_TEXT_START_HIGHLIGHT, startParts);
      },

      setClickedSpan(extracted, span) {
        const parts = span
          ? TextExtraction.bufferRangeToDomParts(
              extracted,
              span.bufferStartOffset,
              span.bufferEndOffset,
            )
          : [];
        setHighlightFromDomParts(CLICKED_TEXT_SPAN_HIGHLIGHT, parts);
      },

      clearExtractedDocument() {
        deleteHighlight(EXTRACTED_TEXT_HIGHLIGHT);
        deleteHighlight(EXTRACTED_TEXT_START_HIGHLIGHT);
      },

      clearClickedSpan() {
        deleteHighlight(CLICKED_TEXT_SPAN_HIGHLIGHT);
      },

      clearBufferedSentences() {
        deleteHighlight(BUFFERED_SENTENCE_HIGHLIGHT);
      },

      clearCurrent() {
        deleteHighlight(CURRENT_SENTENCE_HIGHLIGHT);
        deleteHighlight(CURRENT_WORD_HIGHLIGHT);
      },

      clearAll() {
        deleteHighlight(CURRENT_SENTENCE_HIGHLIGHT);
        deleteHighlight(CURRENT_WORD_HIGHLIGHT);
        deleteHighlight(BUFFERED_SENTENCE_HIGHLIGHT);
        deleteHighlight(EXTRACTED_TEXT_HIGHLIGHT);
        deleteHighlight(EXTRACTED_TEXT_START_HIGHLIGHT);
        deleteHighlight(CLICKED_TEXT_SPAN_HIGHLIGHT);
      },
    };
  }

export function installHighlightStyles(): void {
    if (document.getElementById(HIGHLIGHT_STYLE_ID)) return;

    const style = document.createElement("style");
    style.id = HIGHLIGHT_STYLE_ID;
    style.textContent = `
      ::highlight(${BUFFERED_SENTENCE_HIGHLIGHT}) {
        background-color: rgba(120, 180, 255, 0.22);
      }

      ::highlight(${EXTRACTED_TEXT_HIGHLIGHT}) {
        background-color: rgba(120, 255, 170, 0.18);
      }

      ::highlight(${EXTRACTED_TEXT_START_HIGHLIGHT}) {
        background-color: rgba(255, 80, 180, 0.75);
      }

      ::highlight(${CLICKED_TEXT_SPAN_HIGHLIGHT}) {
        background-color: rgba(80, 255, 245, 0.55);
      }

      ::highlight(${CURRENT_SENTENCE_HIGHLIGHT}) {
        background-color: rgba(255, 230, 120, 0.45);
      }

      ::highlight(${CURRENT_WORD_HIGHLIGHT}) {
        background-color: rgba(255, 170, 80, 0.75);
      }
    `;

    document.documentElement.append(style);
  }

export function supportsCustomHighlights(): boolean {
    return "highlights" in CSS && "Highlight" in window;
  }

  function setHighlightFromDomParts(
    name: string,
    parts: TextExtraction.DomRangePart[],
  ): void {
    if (!supportsCustomHighlights()) return;

    if (!parts.length) {
      deleteHighlight(name);
      return;
    }

    const ranges = TextExtraction.domPartsToRanges(parts);
    CSS.highlights.set(name, new Highlight(...ranges));
  }

  function deleteHighlight(name: string): void {
    if (!supportsCustomHighlights()) return;

    CSS.highlights.delete(name);
  }
