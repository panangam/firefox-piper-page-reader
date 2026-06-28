import * as ScreenReaderHighlighting from "./highlighting";
import * as ScreenReaderPiperClient from "./piperClient";
import * as ScreenReaderReadingController from "./readingController";
import * as TextExtraction from "./textExtraction";
import * as TextSegmentation from "./textSegmentation";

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

type ReadingStatus = {
    kind: "readingStatus";
    isStopped: boolean;
    isPlaying: boolean;
    isPaused: boolean;
    currentSentenceId: number;
    sentenceCount: number;
    currentSentenceText: string | null;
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
    | { kind: "startReading"; force?: boolean; locale?: string }
    | { kind: "toggleReading"; force?: boolean; locale?: string }
    | { kind: "stopReading" }
    | { kind: "nextSentence" }
    | { kind: "previousSentence" }
    | { kind: "setPlaybackSpeed"; playbackSpeed: number }
    | { kind: "getReadingStatus" };

let extractedDocument: TextExtraction.ExtractedDocument | null = null;
  let readingPlan: TextSegmentation.ReadingPlan | null = null;
  let highlightManager: ScreenReaderHighlighting.HighlightManager | null = null;
  let readingController: ScreenReaderReadingController.ReadingController | null = null;
  let clickedSpan: TextExtraction.TextSpan | null = null;
  let debugHighlightExtractedText = true;
  let playbackSpeed = 1;

  const DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY = "debugHighlightExtractedText";
  const PLAYBACK_SPEED_KEY = "playbackSpeed";

  void initializeReaderSettings();

  document.addEventListener("click", handleDocumentClick, {
    capture: true,
    passive: true,
  });

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;

    const debugChange = changes[DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY];

    if (debugChange) {
      debugHighlightExtractedText =
        typeof debugChange.newValue === "boolean" ? debugChange.newValue : true;
      updateDebugExtractedTextHighlight();
    }

    const playbackSpeedChange = changes[PLAYBACK_SPEED_KEY];

    if (playbackSpeedChange) {
      playbackSpeed =
        typeof playbackSpeedChange.newValue === "number" &&
        Number.isFinite(playbackSpeedChange.newValue) &&
        playbackSpeedChange.newValue > 0
          ? playbackSpeedChange.newValue
          : 1;
      readingController?.setPlaybackRate(playbackSpeed);
    }
  });

  browser.runtime.onMessage.addListener((message: unknown) => {
    const extractionMessage = message as ExtractionMessage;

    if (extractionMessage.kind === "extractDocumentText") {
      extractedDocument = extractCurrentDocument();
      updateDebugExtractedTextHighlight();
      return Promise.resolve(summarize(extractedDocument));
    }

    if (extractionMessage.kind === "getTextExtractionSummary") {
      if (!extractedDocument || extractionMessage.force) {
        extractedDocument = extractCurrentDocument();
      }

      updateDebugExtractedTextHighlight();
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
      updateDebugExtractedTextHighlight();
      return Promise.resolve({ kind: "highlightsCleared" });
    }

    if (extractionMessage.kind === "startReading") {
      const controller = ensureReadingController({
        force: extractionMessage.force,
        locale: extractionMessage.locale,
      });
      startFromSelectionOrBeginning(controller);
      exposeDebugObjects();
      return Promise.resolve(getReadingStatus());
    }

    if (extractionMessage.kind === "toggleReading") {
      const controller = ensureReadingController({
        force: extractionMessage.force,
        locale: extractionMessage.locale,
      });
      const status = controller.getStatus();

      if (status.isStopped) {
        startFromSelectionOrBeginning(controller);
      } else if (status.isPlaying) {
        controller.pause();
      } else {
        controller.resume();
      }

      exposeDebugObjects();
      return Promise.resolve(getReadingStatus());
    }

    if (extractionMessage.kind === "nextSentence") {
      readingController?.nextSentence();
      exposeDebugObjects();
      return Promise.resolve(getReadingStatus());
    }

    if (extractionMessage.kind === "previousSentence") {
      readingController?.previousSentence();
      exposeDebugObjects();
      return Promise.resolve(getReadingStatus());
    }

    if (extractionMessage.kind === "setPlaybackSpeed") {
      playbackSpeed = extractionMessage.playbackSpeed;
      readingController?.setPlaybackRate(playbackSpeed);
      exposeDebugObjects();
      return Promise.resolve(getReadingStatus());
    }

    if (extractionMessage.kind === "stopReading") {
      readingController?.stop();
      readingController = null;
      getHighlightManager().clearAll();
      updateDebugExtractedTextHighlight();
      exposeDebugObjects();
      return Promise.resolve({ kind: "readingStopped" });
    }

    if (extractionMessage.kind === "getReadingStatus") {
      return Promise.resolve(getReadingStatus());
    }

    return undefined;
  });

  function extractCurrentDocument(): TextExtraction.ExtractedDocument {
    if (!document.body) {
      throw new Error("Cannot extract text before document.body exists");
    }

    return TextExtraction.extractDocumentText(document.body);
  }

  async function initializeReaderSettings(): Promise<void> {
    const stored = await browser.storage.local.get([
      DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY,
      PLAYBACK_SPEED_KEY,
    ]);
    debugHighlightExtractedText =
      typeof stored[DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY] === "boolean"
        ? stored[DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY]
        : true;
    playbackSpeed =
      typeof stored[PLAYBACK_SPEED_KEY] === "number" &&
      Number.isFinite(stored[PLAYBACK_SPEED_KEY]) &&
      stored[PLAYBACK_SPEED_KEY] > 0
        ? stored[PLAYBACK_SPEED_KEY]
        : 1;

    updateDebugExtractedTextHighlight();
  }

  function updateDebugExtractedTextHighlight(): void {
    if (!debugHighlightExtractedText) {
      getHighlightManager().clearExtractedDocument();
      getHighlightManager().clearClickedSpan();
      exposeDebugObjects();
      return;
    }

    if (!extractedDocument) {
      extractedDocument = extractCurrentDocument();
    }

    getHighlightManager().setExtractedDocument(extractedDocument);
    getHighlightManager().setClickedSpan(extractedDocument, clickedSpan);
    exposeDebugObjects();
  }

  function handleDocumentClick(event: MouseEvent): void {
    if (!extractedDocument) {
      extractedDocument = extractCurrentDocument();
    }

    clickedSpan = TextExtraction.findSpanAtPoint(
      extractedDocument,
      event.clientX,
      event.clientY,
    );

    if (debugHighlightExtractedText) {
      getHighlightManager().setClickedSpan(extractedDocument, clickedSpan);
    }

    playFromClickedSpanIfReading();
    exposeDebugObjects();
  }

  function playFromClickedSpanIfReading(): void {
    if (!clickedSpan || !readingController) return;

    const status = readingController.getStatus();
    if (status.isStopped) return;

    const plan = getOrBuildReadingPlan();
    const sentence = TextSegmentation.findFirstSentenceForSpan(plan, clickedSpan);
    if (!sentence) return;

    readingController.startAtSentence(sentence.id);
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

  function ensureReadingController(args: {
    force?: boolean;
    locale?: string;
  }): ScreenReaderReadingController.ReadingController {
    if (readingController && !args.force) return readingController;

    const plan = buildCurrentReadingPlan(args.locale, args.force);
    readingPlan = plan;
    readingController?.stop();
    readingController = ScreenReaderReadingController.createReadingController({
      readingPlan: plan,
      highlightManager: getHighlightManager(),
      piperClient: createPiperClient(),
      options: { playbackRate: playbackSpeed },
    });

    return readingController;
  }

  function startFromSelectionOrBeginning(
    controller: ScreenReaderReadingController.ReadingController,
  ): void {
    const sentence = findSelectedSentence();

    if (sentence) {
      controller.startAtSentence(sentence.id);
      return;
    }

    controller.start();
  }

  function findSelectedSentence(): TextSegmentation.SentenceUnit | null {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      return null;
    }

    const plan = getOrBuildReadingPlan();
    const span = TextExtraction.findFirstSpanInRange(
      plan.extracted,
      selection.getRangeAt(0),
    );
    if (!span) return null;

    return TextSegmentation.findFirstSentenceForSpan(plan, span);
  }

  function getReadingStatus(): ReadingStatus {
    const status = readingController?.getStatus();

    return {
      kind: "readingStatus",
      isStopped: status?.isStopped ?? true,
      isPlaying: status?.isPlaying ?? false,
      isPaused: status?.isPaused ?? false,
      currentSentenceId: status?.currentSentenceId ?? 0,
      sentenceCount: status?.sentenceCount ?? readingPlan?.sentences.length ?? 0,
      currentSentenceText: status?.currentSentenceText ?? null,
    };
  }

  function exposeDebugObjects(): void {
    Object.assign(window, {
      screenReaderDebug: {
        extracted: extractedDocument,
        clickedSpan,
        readingPlan,
        highlightManager,
        readingController,
        playbackStates: readingController?.playbackStates,
      },
    });
  }
