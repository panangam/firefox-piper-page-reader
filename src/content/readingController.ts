import * as ScreenReaderHighlighting from "./highlighting";
import * as ScreenReaderPiperClient from "./piperClient";
import * as TextSegmentation from "./textSegmentation";

export type SentenceAudioState =
    | "idle"
    | "requested"
    | "ready"
    | "playing"
    | "played"
    | "error";

export interface SentencePlaybackState {
    sentenceId: number;
    audioState: SentenceAudioState;
    requestId?: number;
    output?: ScreenReaderPiperClient.PiperSentenceOutput;
    wordTimings?: WordTiming[];
    error?: string;
  }

export interface WordTiming {
    word: TextSegmentation.WordUnit;
    startMs: number;
    endMs: number;
  }

export interface ReadingControllerOptions {
    sentenceLookahead?: number;
    playbackRate?: number;
  }

export interface ReadingController {
    start(): void;
    pause(): void;
    resume(): void;
    stop(): void;
    startAtSentence(sentenceId: number): void;
    jumpToSentence(sentenceId: number): void;
    nextSentence(): void;
    previousSentence(): void;
    setPlaybackRate(playbackRate: number): void;
    getStatus(): ReadingControllerStatus;
    playbackStates: Map<number, SentencePlaybackState>;
  }

export interface ReadingControllerStatus {
    isStopped: boolean;
    isPlaying: boolean;
    isPaused: boolean;
    currentSentenceId: number;
    sentenceCount: number;
    currentSentenceText: string | null;
  }

export type CreateReadingControllerArgs = {
    readingPlan: TextSegmentation.ReadingPlan;
    highlightManager: ScreenReaderHighlighting.HighlightManager;
    piperClient: ScreenReaderPiperClient.PiperClient;
    options: ReadingControllerOptions;
  };

  const DEFAULT_SENTENCE_LOOKAHEAD = 3;
  const DEFAULT_PLAYBACK_RATE = 1;

export function createReadingController(args: CreateReadingControllerArgs): ReadingController {
    const {
      readingPlan,
      highlightManager,
      piperClient,
      options,
    } = args;
    const sentenceLookahead = options.sentenceLookahead ?? DEFAULT_SENTENCE_LOOKAHEAD;
    const playbackStates = new Map<number, SentencePlaybackState>();
    const audio = new Audio();
    let playbackRate = options.playbackRate ?? DEFAULT_PLAYBACK_RATE;
    let currentSentenceId = 0;
    let bufferCursor = 0;
    let currentWordId: number | null = null;
    let wordHighlightFrameId: number | null = null;
    let stopped = true;
    let pausedByUser = false;
    audio.playbackRate = playbackRate;

    piperClient.onOutput((output) => {
      const state = playbackStates.get(output.sentenceId);
      const sentence = readingPlan.sentenceById.get(output.sentenceId);

      if (!state || !sentence || stopped || state.requestId !== output.requestId) {
        URL.revokeObjectURL(output.objectUrl);
        return;
      }

      state.output = output;
      state.wordTimings = buildApproximateWordTimings(sentence, output.durationMs);
      state.audioState = "ready";
      state.requestId = undefined;

      tryPlayCurrent();
      fillBufferWindow();
      updateBufferedSentenceHighlights();
    });

    piperClient.onError((error) => {
      if (error.sentenceId === undefined) return;

      handleSentenceError(error.sentenceId, error.message);
    });

    audio.addEventListener("ended", () => {
      stopWordHighlightLoop();

      const state = playbackStates.get(currentSentenceId);
      if (state) state.audioState = "played";

      highlightManager.setCurrentWord(null);
      highlightManager.setCurrentSentence(null);

      currentSentenceId += 1;

      tryPlayCurrent();
      fillBufferWindow();
      updateBufferedSentenceHighlights();
    });

    audio.addEventListener("pause", () => {
      stopWordHighlightLoop();
    });

    audio.addEventListener("play", () => {
      const sentence = readingPlan.sentenceById.get(currentSentenceId);
      const state = playbackStates.get(currentSentenceId);

      if (sentence && state) {
        startWordHighlightLoop(state);
      }
    });

    return {
      playbackStates,

      start() {
        if (stopped || playbackStates.size === 0) {
          initializePlaybackStates();
        } else {
          interruptPlaybackWithoutClearingCache();
        }

        stopped = false;
        pausedByUser = false;
        currentSentenceId = 0;
        bufferCursor = currentSentenceId;
        piperClient.warmup();
        fillBufferWindow();
        tryPlayCurrent();
      },

      pause() {
        pausedByUser = true;
        audio.pause();
      },

      resume() {
        if (stopped) {
          this.start();
          return;
        }

        pausedByUser = false;

        if (!audio.src) {
          tryPlayCurrent();
          fillBufferWindow();
          return;
        }

        void audio.play();
      },

      stop,

      startAtSentence(sentenceId) {
        if (!readingPlan.sentenceById.has(sentenceId)) return;

        if (stopped || playbackStates.size === 0) {
          initializePlaybackStates();
        } else {
          interruptPlaybackWithoutClearingCache();
        }

        stopped = false;
        pausedByUser = false;
        currentSentenceId = sentenceId;
        bufferCursor = currentSentenceId;
        piperClient.warmup();
        fillBufferWindow();
        tryPlayCurrent();
      },

      jumpToSentence(sentenceId) {
        if (!readingPlan.sentenceById.has(sentenceId)) return;

        pausedByUser = false;
        resetInterruptedSentenceState();
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        stopWordHighlightLoop();
        highlightManager.clearCurrent();
        currentSentenceId = sentenceId;
        bufferCursor = currentSentenceId;
        currentWordId = null;

        fillBufferWindow();
        tryPlayCurrent();
        updateBufferedSentenceHighlights();
      },

      nextSentence() {
        const nextSentenceId = Math.min(
          currentSentenceId + 1,
          Math.max(0, readingPlan.sentences.length - 1),
        );
        this.jumpToSentence(nextSentenceId);
      },

      previousSentence() {
        const previousSentenceId = Math.max(0, currentSentenceId - 1);
        this.jumpToSentence(previousSentenceId);
      },

      setPlaybackRate(nextPlaybackRate) {
        playbackRate = nextPlaybackRate;
        audio.playbackRate = playbackRate;
      },

      getStatus() {
        const currentSentence =
          readingPlan.sentenceById.get(currentSentenceId) ?? null;

        return {
          isStopped: stopped,
          isPlaying: !stopped && !audio.paused && !audio.ended,
          isPaused: !stopped && pausedByUser,
          currentSentenceId,
          sentenceCount: readingPlan.sentences.length,
          currentSentenceText: currentSentence?.text ?? null,
        };
      },
    };

    function initializePlaybackStates(): void {
      playbackStates.clear();

      for (const sentence of readingPlan.sentences) {
        playbackStates.set(sentence.id, {
          sentenceId: sentence.id,
          audioState: "idle",
        });
      }
    }

    function fillBufferWindow(): void {
      while (bufferCursor < currentSentenceId + sentenceLookahead) {
        requestAudioIfNeeded(bufferCursor);
        bufferCursor += 1;
      }
    }

    function requestAudioIfNeeded(sentenceId: number): void {
      const state = playbackStates.get(sentenceId);
      if (!state || state.audioState !== "idle") return;

      const sentence = readingPlan.sentenceById.get(sentenceId);
      if (!sentence) return;

      state.audioState = "requested";
      state.requestId = piperClient.synthesizeSentence(sentence);
    }

    function updateBufferedSentenceHighlights(): void {
      const bufferedSentences: TextSegmentation.SentenceUnit[] = [];

      for (const state of playbackStates.values()) {
        if (!state.output || state.audioState === "playing") continue;

        const sentence = readingPlan.sentenceById.get(state.sentenceId);
        if (sentence) bufferedSentences.push(sentence);
      }

      highlightManager.setBufferedSentences(bufferedSentences);
    }

    function tryPlayCurrent(): void {
      const state = playbackStates.get(currentSentenceId);
      const sentence = readingPlan.sentenceById.get(currentSentenceId);

      if (!state || !sentence) {
        highlightManager.clearCurrent();
        return;
      }

      currentWordId = null;
      highlightManager.setCurrentSentence(sentence);
      highlightManager.setCurrentWord(null);

      if (stopped || pausedByUser || state.audioState === "playing") return;

      if (state.output) {
        playSentence(currentSentenceId);
        return;
      }

      requestAudioIfNeeded(currentSentenceId);
    }

    function playSentence(sentenceId: number): void {
      const sentence = readingPlan.sentenceById.get(sentenceId);
      const state = playbackStates.get(sentenceId);

      if (!sentence || !state?.output) return;

      currentSentenceId = sentenceId;
      currentWordId = null;
      state.audioState = "playing";

      highlightManager.setCurrentSentence(sentence);
      highlightManager.setCurrentWord(null);
      updateBufferedSentenceHighlights();

      audio.src = state.output.objectUrl;
      audio.currentTime = 0;
      audio.playbackRate = playbackRate;
      startWordHighlightLoop(state);
      void audio.play();
    }

    function resetInterruptedSentenceState(): void {
      const state = playbackStates.get(currentSentenceId);
      if (!state || state.audioState !== "playing") return;

      state.audioState = state.output ? "ready" : "idle";
    }

    function interruptPlaybackWithoutClearingCache(): void {
      resetInterruptedSentenceState();
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      stopWordHighlightLoop();
    }

    function startWordHighlightLoop(state: SentencePlaybackState): void {
      stopWordHighlightLoop();

      const timings = state.wordTimings ?? [];

      const tick = () => {
        if (audio.paused || audio.ended) {
          wordHighlightFrameId = null;
          return;
        }

        const elapsedMs = audio.currentTime * 1000;
        const activeWord = findActiveWord(timings, elapsedMs);

        if ((activeWord?.id ?? null) !== currentWordId) {
          currentWordId = activeWord?.id ?? null;
          highlightManager.setCurrentWord(activeWord ?? null);
        }

        wordHighlightFrameId = requestAnimationFrame(tick);
      };

      wordHighlightFrameId = requestAnimationFrame(tick);
    }

    function stopWordHighlightLoop(): void {
      if (wordHighlightFrameId === null) return;

      cancelAnimationFrame(wordHighlightFrameId);
      wordHighlightFrameId = null;
    }

    function handleSentenceError(sentenceId: number, message: string): void {
      const state = playbackStates.get(sentenceId);
      if (!state) return;

      state.audioState = "error";
      state.error = message;

      if (sentenceId === currentSentenceId) {
        currentSentenceId += 1;
        tryPlayCurrent();
        fillBufferWindow();
      }

      updateBufferedSentenceHighlights();
    }

    function stop(): void {
      stopped = true;
      pausedByUser = false;
      piperClient.clearPendingRequests();
      stopWordHighlightLoop();

      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      currentWordId = null;
      highlightManager.clearCurrent();
      highlightManager.clearBufferedSentences();

      for (const state of playbackStates.values()) {
        if (state.output?.objectUrl) {
          URL.revokeObjectURL(state.output.objectUrl);
        }
      }

      playbackStates.clear();
    }
  }

export function buildApproximateWordTimings(
    sentence: TextSegmentation.SentenceUnit,
    durationMs: number,
  ): WordTiming[] {
    const words = sentence.words;
    if (!words.length) return [];

    const weights = words.map((word) => wordTimingWeight(word.text));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    let cursor = 0;

    return words.map((word, index) => {
      const startRatio = cursor / totalWeight;
      cursor += weights[index];
      const endRatio = cursor / totalWeight;

      return {
        word,
        startMs: startRatio * durationMs,
        endMs: endRatio * durationMs,
      };
    });
  }

export function findActiveWord(
    timings: WordTiming[],
    elapsedMs: number,
  ): TextSegmentation.WordUnit | null {
    for (const timing of timings) {
      if (elapsedMs >= timing.startMs && elapsedMs < timing.endMs) {
        return timing.word;
      }
    }

    return null;
  }

  function wordTimingWeight(text: string): number {
    const compact = text.replace(/\s+/g, "");
    return Math.max(1, compact.length);
  }
