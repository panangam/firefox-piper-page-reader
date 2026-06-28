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
    const sentenceSegmenter = new Intl.Segmenter(locale, {
      granularity: "sentence",
    });
    const wordSegmenter = new Intl.Segmenter(locale, {
      granularity: "word",
    });
    const sentences: SentenceUnit[] = [];

    for (const span of extracted.spans) {
      for (const segment of sentenceSegmenter.segment(span.text)) {
        const rawStart = span.bufferStartOffset + segment.index;
        const rawEnd = rawStart + segment.segment.length;
        const trimmed = trimBufferRange(extracted.text, rawStart, rawEnd);

        if (!trimmed) continue;

        const sentenceId = sentences.length;
        const sentenceText = extracted.text.slice(trimmed.start, trimmed.end);
        const words = buildWordsForSentence({
          extracted,
          sentenceId,
          sentenceText,
          sentenceStartOffset: trimmed.start,
          wordSegmenter,
        });

        sentences.push({
          id: sentenceId,
          text: sentenceText,
          bufferStartOffset: trimmed.start,
          bufferEndOffset: trimmed.end,
          domParts: TextExtraction.bufferRangeToDomParts(
            extracted,
            trimmed.start,
            trimmed.end,
          ),
          words,
        });
      }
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
