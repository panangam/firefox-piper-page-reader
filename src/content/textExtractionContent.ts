{
  type ExtractionSummary = {
    kind: "textExtractionSummary";
    text: string;
    textLength: number;
    spanCount: number;
    bufferRunCount: number;
  };

  type ReadingPlanSummary = {
    kind: "readingPlanSummary";
    text: string;
    textLength: number;
    locale: string;
    sentenceCount: number;
    wordCount: number;
    sentences: Array<{
      id: number;
      text: string;
      bufferStartOffset: number;
      bufferEndOffset: number;
      wordCount: number;
      words: string[];
    }>;
  };

  type ExtractionMessage =
    | { kind: "extractDocumentText"; force?: boolean }
    | { kind: "getTextExtractionSummary"; force?: boolean }
    | { kind: "buildReadingPlan"; force?: boolean; locale?: string }
    | { kind: "getReadingPlanSummary"; force?: boolean; locale?: string }
    | { kind: "setCurrentSentenceHighlight"; sentenceId: number }
    | { kind: "setCurrentWordHighlight"; sentenceId: number; wordId: number }
    | { kind: "setBufferedSentenceHighlights"; sentenceIds: number[] }
    | { kind: "clearHighlights" }
    | { kind: "startReading"; force?: boolean; locale?: string; debugHighlightBufferedSentences?: boolean }
    | { kind: "stopReading" };

  let extractedDocument: TextExtraction.ExtractedDocument | null = null;
  let readingPlan: TextSegmentation.ReadingPlan | null = null;
  let highlightManager: ScreenReaderHighlighting.HighlightManager | null = null;
  let readingController: ScreenReaderReadingController.ReadingController | null = null;

  browser.runtime.onMessage.addListener((message: unknown) => {
    const extractionMessage = message as ExtractionMessage;

    if (extractionMessage.kind === "extractDocumentText") {
      extractedDocument = extractCurrentDocument();
      return Promise.resolve(summarize(extractedDocument));
    }

    if (extractionMessage.kind === "getTextExtractionSummary") {
      if (!extractedDocument || extractionMessage.force) {
        extractedDocument = extractCurrentDocument();
      }

      return Promise.resolve(summarize(extractedDocument));
    }

    if (extractionMessage.kind === "buildReadingPlan") {
      readingPlan = buildCurrentReadingPlan(
        extractionMessage.locale,
        extractionMessage.force,
      );
      exposeDebugObjects();
      return Promise.resolve(summarizeReadingPlan(readingPlan));
    }

    if (extractionMessage.kind === "getReadingPlanSummary") {
      if (!readingPlan || extractionMessage.force) {
        readingPlan = buildCurrentReadingPlan(extractionMessage.locale, true);
      }

      exposeDebugObjects();
      return Promise.resolve(summarizeReadingPlan(readingPlan));
    }

    if (extractionMessage.kind === "setCurrentSentenceHighlight") {
      const plan = getOrBuildReadingPlan();
      const sentence = plan.sentenceById.get(extractionMessage.sentenceId) ?? null;
      getHighlightManager().setCurrentSentence(sentence);
      return Promise.resolve({ kind: "highlightUpdated" });
    }

    if (extractionMessage.kind === "setCurrentWordHighlight") {
      const plan = getOrBuildReadingPlan();
      const sentence = plan.sentenceById.get(extractionMessage.sentenceId);
      const word = sentence?.words[extractionMessage.wordId] ?? null;
      getHighlightManager().setCurrentWord(word);
      return Promise.resolve({ kind: "highlightUpdated" });
    }

    if (extractionMessage.kind === "setBufferedSentenceHighlights") {
      const plan = getOrBuildReadingPlan();
      const sentences = extractionMessage.sentenceIds
        .map((sentenceId) => plan.sentenceById.get(sentenceId))
        .filter((sentence): sentence is TextSegmentation.SentenceUnit => Boolean(sentence));
      getHighlightManager().setBufferedSentences(sentences);
      return Promise.resolve({ kind: "highlightUpdated" });
    }

    if (extractionMessage.kind === "clearHighlights") {
      getHighlightManager().clearAll();
      return Promise.resolve({ kind: "highlightsCleared" });
    }

    if (extractionMessage.kind === "startReading") {
      const plan = buildCurrentReadingPlan(
        extractionMessage.locale,
        extractionMessage.force,
      );
      readingPlan = plan;
      readingController?.stop();
      readingController = ScreenReaderReadingController.createReadingController({
        readingPlan: plan,
        highlightManager: getHighlightManager(),
        piperClient: createPiperClient(),
        options: {
          debugHighlightBufferedSentences:
            extractionMessage.debugHighlightBufferedSentences ?? false,
        },
      });
      exposeDebugObjects();
      readingController.start();
      return Promise.resolve(summarizeReadingPlan(plan));
    }

    if (extractionMessage.kind === "stopReading") {
      readingController?.stop();
      readingController = null;
      getHighlightManager().clearAll();
      exposeDebugObjects();
      return Promise.resolve({ kind: "readingStopped" });
    }

    return undefined;
  });

  function extractCurrentDocument(): TextExtraction.ExtractedDocument {
    if (!document.body) {
      throw new Error("Cannot extract text before document.body exists");
    }

    return TextExtraction.extractDocumentText(document.body);
  }

  function summarize(extracted: TextExtraction.ExtractedDocument): ExtractionSummary {
    return {
      kind: "textExtractionSummary",
      text: extracted.text,
      textLength: extracted.text.length,
      spanCount: extracted.spans.length,
      bufferRunCount: extracted.bufferRuns.length,
    };
  }

  function getOrBuildReadingPlan(): TextSegmentation.ReadingPlan {
    if (!readingPlan) {
      readingPlan = buildCurrentReadingPlan();
    }

    return readingPlan;
  }

  function buildCurrentReadingPlan(
    locale: string = navigator.language,
    force = false,
  ): TextSegmentation.ReadingPlan {
    if (!extractedDocument || force) {
      extractedDocument = extractCurrentDocument();
    }

    return TextSegmentation.buildReadingPlan(extractedDocument, locale);
  }

  function summarizeReadingPlan(
    plan: TextSegmentation.ReadingPlan,
  ): ReadingPlanSummary {
    return {
      kind: "readingPlanSummary",
      text: plan.extracted.text,
      textLength: plan.extracted.text.length,
      locale: plan.locale,
      sentenceCount: plan.sentences.length,
      wordCount: plan.sentences.reduce(
        (count, sentence) => count + sentence.words.length,
        0,
      ),
      sentences: plan.sentences.map((sentence) => ({
        id: sentence.id,
        text: sentence.text,
        bufferStartOffset: sentence.bufferStartOffset,
        bufferEndOffset: sentence.bufferEndOffset,
        wordCount: sentence.words.length,
        words: sentence.words.map((word) => word.text),
      })),
    };
  }

  function getHighlightManager(): ScreenReaderHighlighting.HighlightManager {
    if (!highlightManager) {
      highlightManager = ScreenReaderHighlighting.createHighlightManager();
    }

    return highlightManager;
  }

  function createPiperClient(): ScreenReaderPiperClient.PiperClient {
    return ScreenReaderPiperClient.createPiperClient({
      portName: "piper-client",
    });
  }

  function exposeDebugObjects(): void {
    Object.assign(window, {
      screenReaderDebug: {
        extracted: extractedDocument,
        readingPlan,
        highlightManager,
        readingController,
        playbackStates: readingController?.playbackStates,
      },
    });
  }
}
