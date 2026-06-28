import type * as TextSegmentation from "./textSegmentation";

export type PiperProgress = {
    requestId?: number;
    sentenceId?: number;
    value: number;
    message?: string;
  };

export type PiperError = {
    requestId?: number;
    sentenceId?: number;
    message: string;
  };

export interface PiperSentenceOutput {
    requestId: number;
    sentenceId: number;
    input: string;
    file: Blob;
    objectUrl: string;
    durationMs: number;
    phonemes: Array<string | undefined>;
    phonemeIds: number[];
  }

export interface PiperClient {
    warmup(): void;
    synthesizeSentence(sentence: TextSegmentation.SentenceUnit): number;
    clearPendingRequests(): void;
    onOutput(callback: (output: PiperSentenceOutput) => void): void;
    onError(callback: (error: PiperError) => void): void;
    onProgress(callback: (progress: PiperProgress) => void): void;
  }

export type CreatePiperClientOptions = {
    portName?: string;
  };

  type PiperPortRequest =
    | { kind: "warmup" }
    | { kind: "synthesize"; requestId: number; input: string };

  type PiperPortResponse =
    | { kind: "progress"; requestId?: number; value: number; message?: string }
    | { kind: "ready" }
    | {
        kind: "output";
        requestId: number;
        input: string;
        file: Blob;
        duration: number;
        phonemes: Array<string | undefined>;
        phonemeIds: number[];
      }
    | { kind: "error"; requestId?: number; message: string };

export function createPiperClient(
    options: CreatePiperClientOptions = {},
  ): PiperClient {
    const requestIdToSentenceId = new Map<number, number>();
    const outputCallbacks: Array<(output: PiperSentenceOutput) => void> = [];
    const errorCallbacks: Array<(error: PiperError) => void> = [];
    const progressCallbacks: Array<(progress: PiperProgress) => void> = [];
    let nextRequestId = 1;
    let port: browser.runtime.Port | null = null;

    return {
      warmup() {
        postPortMessage({ kind: "warmup" });
      },

      synthesizeSentence(sentence) {
        const requestId = nextRequestId;
        nextRequestId += 1;
        requestIdToSentenceId.set(requestId, sentence.id);

        postPortMessage({
          kind: "synthesize",
          requestId,
          input: sentence.text,
        });

        return requestId;
      },

      clearPendingRequests() {
        requestIdToSentenceId.clear();
      },

      onOutput(callback) {
        outputCallbacks.push(callback);
      },

      onError(callback) {
        errorCallbacks.push(callback);
      },

      onProgress(callback) {
        progressCallbacks.push(callback);
      },
    };

    function postPortMessage(message: PiperPortRequest): void {
      if (!port) {
        port = browser.runtime.connect({
          name: options.portName ?? "piper-client",
        });
        port.onMessage.addListener((response) => {
          handlePortMessage(response as PiperPortResponse);
        });
        port.onDisconnect.addListener(() => {
          port = null;
          emitError({ message: "Disconnected from Piper background client" });
        });
      }

      port.postMessage(message);
    }

    function handlePortMessage(message: PiperPortResponse): void {
      if (message.kind === "progress") {
        emitProgress({
          requestId: message.requestId,
          sentenceId: message.requestId
            ? requestIdToSentenceId.get(message.requestId)
            : undefined,
          value: message.value,
          message: message.message,
        });
        return;
      }

      if (message.kind === "ready") {
        emitProgress({
          value: 100,
          message: "Piper ready",
        });
        return;
      }

      if (message.kind === "output") {
        const sentenceId = requestIdToSentenceId.get(message.requestId);
        if (sentenceId === undefined) return;

        requestIdToSentenceId.delete(message.requestId);
        emitOutput({
          requestId: message.requestId,
          sentenceId,
          input: message.input,
          file: message.file,
          objectUrl: URL.createObjectURL(message.file),
          durationMs: message.duration,
          phonemes: message.phonemes,
          phonemeIds: message.phonemeIds,
        });
        return;
      }

      if (message.kind === "error") {
        const sentenceId = message.requestId
          ? requestIdToSentenceId.get(message.requestId)
          : undefined;
        if (message.requestId) requestIdToSentenceId.delete(message.requestId);

        emitError({
          requestId: message.requestId,
          sentenceId,
          message: message.message,
        });
      }
    }

    function emitOutput(output: PiperSentenceOutput): void {
      for (const callback of outputCallbacks) {
        callback(output);
      }
    }

    function emitError(error: PiperError): void {
      for (const callback of errorCallbacks) {
        callback(error);
      }
    }

    function emitProgress(progress: PiperProgress): void {
      for (const callback of progressCallbacks) {
        callback(progress);
      }
    }
  }
