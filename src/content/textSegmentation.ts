import * as TextExtraction from "./textExtraction";

export interface ReadingPlan {
    extracted: TextExtraction.ExtractedDocument;
    locale: string;
    sentences: SentenceUnit[];
    sentenceById: Map<number, SentenceUnit>;
  }

export interface SentenceUnit {
    id: number;
    text: string;
    bufferStartOffset: number;
    bufferEndOffset: number;
    domParts: TextExtraction.DomRangePart[];
    words: WordUnit[];
  }

export interface WordUnit {
    id: number;
    sentenceId: number;
    text: string;
    bufferStartOffset: number;
    bufferEndOffset: number;
    sentenceStartOffset: number;
    sentenceEndOffset: number;
    domParts: TextExtraction.DomRangePart[];
  }

  type TrimmedBufferRange = {
    start: number;
    end: number;
  };

export function buildReadingPlan(
    extracted: TextExtraction.ExtractedDocument,
    locale: string = navigator.language,
  ): ReadingPlan {
    const wordSegmenter = new Intl.Segmenter(locale, {
      granularity: "word",
    });
    const sentences: SentenceUnit[] = [];

    for (const span of extracted.spans) {
      // Currently each SentenceUnit comes directly from one TextSpan. Keep this
      // separate so future audio chunking can diverge from extraction spans.
      const sentenceId = sentences.length;
      const words = buildWordsForSentence({
        extracted,
        sentenceId,
        sentenceText: span.text,
        sentenceStartOffset: span.bufferStartOffset,
        wordSegmenter,
      });

      sentences.push({
        id: sentenceId,
        text: span.text,
        bufferStartOffset: span.bufferStartOffset,
        bufferEndOffset: span.bufferEndOffset,
        domParts: TextExtraction.bufferRangeToDomParts(
          extracted,
          span.bufferStartOffset,
          span.bufferEndOffset,
        ),
        words,
      });
    }

    return {
      extracted,
      locale,
      sentences,
      sentenceById: new Map(sentences.map((sentence) => [sentence.id, sentence])),
    };
  }

export function trimBufferRange(
    text: string,
    start: number,
    end: number,
  ): TrimmedBufferRange | null {
    let trimmedStart = start;
    let trimmedEnd = end;

    while (trimmedStart < trimmedEnd && /\s/.test(text[trimmedStart])) {
      trimmedStart += 1;
    }
    while (trimmedEnd > trimmedStart && /\s/.test(text[trimmedEnd - 1])) {
      trimmedEnd -= 1;
    }

    if (trimmedStart >= trimmedEnd) return null;

    return {
      start: trimmedStart,
      end: trimmedEnd,
    };
  }

export function findFirstSentenceForSpan(
    plan: ReadingPlan,
    span: TextExtraction.TextSpan,
  ): SentenceUnit | null {
    for (const sentence of plan.sentences) {
      const overlapsSpan =
        sentence.bufferEndOffset > span.bufferStartOffset &&
        sentence.bufferStartOffset < span.bufferEndOffset;

      if (overlapsSpan) return sentence;
    }

    return null;
  }

  function buildWordsForSentence(args: {
    extracted: TextExtraction.ExtractedDocument;
    wordSegmenter: Intl.Segmenter;
    sentenceId: number;
    sentenceText: string;
    sentenceStartOffset: number;
  }): WordUnit[] {
    const {
      extracted,
      wordSegmenter,
      sentenceId,
      sentenceText,
      sentenceStartOffset,
    } = args;
    const words: WordUnit[] = [];

    for (const segment of wordSegmenter.segment(sentenceText)) {
      if (!segment.isWordLike) continue;

      const sentenceLocalStart = segment.index;
      const sentenceLocalEnd = sentenceLocalStart + segment.segment.length;
      const bufferStart = sentenceStartOffset + sentenceLocalStart;
      const bufferEnd = sentenceStartOffset + sentenceLocalEnd;

      words.push({
        id: words.length,
        sentenceId,
        text: segment.segment,
        bufferStartOffset: bufferStart,
        bufferEndOffset: bufferEnd,
        sentenceStartOffset: sentenceLocalStart,
        sentenceEndOffset: sentenceLocalEnd,
        domParts: TextExtraction.bufferRangeToDomParts(
          extracted,
          bufferStart,
          bufferEnd,
        ),
      });
    }

    return words;
  }
