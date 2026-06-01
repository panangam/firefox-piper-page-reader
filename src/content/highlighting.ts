namespace ScreenReaderHighlighting {
  export const CURRENT_SENTENCE_HIGHLIGHT = "screen-reader-current-sentence";
  export const CURRENT_WORD_HIGHLIGHT = "screen-reader-current-word";
  export const BUFFERED_SENTENCE_HIGHLIGHT = "screen-reader-buffered-sentence";

  const HIGHLIGHT_STYLE_ID = "screen-reader-highlight-style";

  export interface HighlightManager {
    setCurrentSentence(sentence: TextSegmentation.SentenceUnit | null): void;
    setCurrentWord(word: TextSegmentation.WordUnit | null): void;
    setBufferedSentences(sentences: TextSegmentation.SentenceUnit[]): void;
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
}
