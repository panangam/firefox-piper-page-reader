{
  type PlaybackState =
    | "idle"
    | "loading"
    | "ready"
    | "synthesizing"
    | "playing"
    | "paused"
    | "error";

  type StatusMessage = {
    kind: "status";
    state: PlaybackState;
    message: string;
    progress: number;
    isPlaying: boolean;
  };

  type PopupMessage =
    | { kind: "togglePlayPause" }
    | { kind: "nextSentence" }
    | { kind: "previousSentence" }
    | { kind: "stopReading" }
    | { kind: "getReadingStatus" };

  type ContentReadingMessage =
    | { kind: "toggleReading"; force?: boolean }
    | { kind: "nextSentence" }
    | { kind: "previousSentence" }
    | { kind: "stopReading" }
    | { kind: "getReadingStatus" };

  type ContentReadingStatus =
    | {
        kind: "readingStatus";
        isStopped: boolean;
        isPlaying: boolean;
        isPaused: boolean;
        currentSentenceId: number;
        sentenceCount: number;
        currentSentenceText: string | null;
      }
    | { kind: "readingStopped" };

  type PiperPortMessage =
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

  type PiperPortRequestOwner = {
    port: browser.runtime.Port;
    requestId: number;
  };

  type PiperUrls = {
    piperPhonemizeJsUrl: string;
    piperPhonemizeWasmUrl: string;
    piperPhonemizeDataUrl: string;
    modelUrl: string;
    modelConfigUrl: string;
    onnxJsUrl: string;
    onnxWasmBaseUrl: string;
  };

  type WorkerRequest =
    | ({ kind: "warmup" } & PiperUrls)
    | ({
        kind: "synthesize";
        requestId: number;
        input: string;
        speakerId: number | null;
        speed: number;
      } & PiperUrls);

  type WorkerResponse =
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

  const VOICE = {
    modelPath: "vendor/piper/models/en_US-ryan-medium.onnx",
    configPath: "vendor/piper/models/en_US-ryan-medium.onnx.json",
    speakerId: null as number | null,
  };

  const PIPER_RUNTIME = {
    workerPath: "workers/piper-worker.js",
    phonemizeJsPath: "vendor/piper/piper_phonemize.js",
    phonemizeWasmPath: "vendor/piper/piper_phonemize.wasm",
    phonemizeDataPath: "vendor/piper/piper_phonemize.data",
    onnxJsPath: "vendor/piper/onnx/ort.min.js",
    onnxWasmBasePath: "vendor/piper/onnx/",
  };

  const DEFAULT_SETTINGS = {
    debugHighlightExtractedText: true,
    speechSpeed: 1,
    playbackSpeed: 1,
  };

  const popupPorts = new Set<browser.runtime.Port>();
  const piperPorts = new Set<browser.runtime.Port>();
  const piperPortRequestOwners = new Map<number, PiperPortRequestOwner>();

  let worker: Worker | undefined;
  let nextWorkerRequestId = 0;
  let state: Omit<StatusMessage, "kind"> = {
    state: "idle",
    message: "Ready",
    progress: 0,
    isPlaying: false,
  };

  ensureWorker();
  void ensureStoredSettings();
  warmPiper();

  browser.runtime.onConnect.addListener((port) => {
    if (port.name === "popup") {
      connectPopup(port);
      return;
    }

    if (port.name === "piper-client") {
      connectPiperClient(port);
    }
  });

  function connectPopup(port: browser.runtime.Port): void {
    popupPorts.add(port);
    port.postMessage({ kind: "status", ...state } satisfies StatusMessage);
    void routePopupCommand({ kind: "getReadingStatus" });

    port.onMessage.addListener((message) => {
      void routePopupCommand(message as PopupMessage);
    });

    port.onDisconnect.addListener(() => {
      popupPorts.delete(port);
    });
  }

  function connectPiperClient(port: browser.runtime.Port): void {
    piperPorts.add(port);

    port.onMessage.addListener((message) => {
      void handlePiperPortMessage(port, message as PiperPortMessage);
    });

    port.onDisconnect.addListener(() => {
      piperPorts.delete(port);

      for (const [workerRequestId, owner] of piperPortRequestOwners) {
        if (owner.port === port) {
          piperPortRequestOwners.delete(workerRequestId);
        }
      }
    });
  }

  function warmPiper(): void {
    setStatus("loading", "Loading Piper model", 0, false);
    postWorkerMessage({
      kind: "warmup",
      ...piperUrls(),
    });
  }

  async function ensureStoredSettings(): Promise<void> {
    const storedSettings = await browser.storage.local.get();
    const nextSettings: Partial<typeof DEFAULT_SETTINGS> = {};

    if (typeof storedSettings.debugHighlightExtractedText !== "boolean") {
      nextSettings.debugHighlightExtractedText =
        DEFAULT_SETTINGS.debugHighlightExtractedText;
    }

    if (typeof storedSettings.speechSpeed !== "number") {
      nextSettings.speechSpeed = DEFAULT_SETTINGS.speechSpeed;
    }

    if (typeof storedSettings.playbackSpeed !== "number") {
      nextSettings.playbackSpeed = DEFAULT_SETTINGS.playbackSpeed;
    }

    if (Object.keys(nextSettings).length) {
      await browser.storage.local.set(nextSettings);
    }
  }

  function ensureWorker(): void {
    if (worker) return;

    worker = new Worker(extensionUrl(PIPER_RUNTIME.workerPath));
    worker.addEventListener("message", handleWorkerMessage);
    worker.addEventListener("error", (event) => {
      setStatus("error", event.message || "Piper worker failed", 0, false);
    });
  }

  function postWorkerMessage(message: WorkerRequest): void {
    ensureWorker();
    worker?.postMessage(message);
  }

  function handleWorkerMessage(event: MessageEvent<WorkerResponse>): void {
    const data = event.data;

    if ("requestId" in data && data.requestId) {
      const owner = piperPortRequestOwners.get(data.requestId);
      if (owner) {
        routePiperPortWorkerMessage(owner, data);
      }
      return;
    }

    if (data.kind === "progress") {
      if (isReaderUiActive()) return;

      setStatus("loading", data.message || `Loading ${data.value}%`, data.value, false);
      return;
    }

    if (data.kind === "ready") {
      broadcastPiperPortResponse({ kind: "ready" });
      if (!isReaderUiActive()) {
        setStatus("ready", "Piper ready", 100, false);
      }
      return;
    }

    if (data.kind === "error") {
      setStatus("error", data.message, 0, false);
    }
  }

  async function routePopupCommand(message: PopupMessage): Promise<void> {
    const contentMessage = popupMessageToContentMessage(message);

    if (message.kind !== "getReadingStatus") {
      setStatus("synthesizing", "Contacting active tab", 0, true);
    }

    try {
      const tabId = await getActiveTabId();
      if (tabId === undefined) {
        setStatus("error", "No active tab available", 0, false);
        return;
      }

      const response = await browser.tabs.sendMessage(
        tabId,
        contentMessage,
      ) as ContentReadingStatus;
      renderContentReadingStatus(response);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      setStatus(
        "error",
        messageText || "Could not control reader on this page",
        0,
        false,
      );
    }
  }

  function popupMessageToContentMessage(
    message: PopupMessage,
  ): ContentReadingMessage {
    if (message.kind === "togglePlayPause") return { kind: "toggleReading" };
    if (message.kind === "nextSentence") return { kind: "nextSentence" };
    if (message.kind === "previousSentence") return { kind: "previousSentence" };
    if (message.kind === "stopReading") return { kind: "stopReading" };
    return { kind: "getReadingStatus" };
  }

  async function getActiveTabId(): Promise<number | undefined> {
    const tabs = await browser.tabs.query({
      active: true,
      currentWindow: true,
    });

    return tabs[0]?.id;
  }

  function renderContentReadingStatus(status: ContentReadingStatus): void {
    if (status.kind === "readingStopped" || status.isStopped) {
      setStatus("ready", "Ready", 100, false);
      return;
    }

    const position =
      status.sentenceCount > 0
        ? `${status.currentSentenceId + 1}/${status.sentenceCount}`
        : "0/0";

    if (status.isPaused) {
      setStatus("paused", `Paused at sentence ${position}`, 100, false);
      return;
    }

    if (status.isPlaying) {
      setStatus("playing", `Reading sentence ${position}`, 100, true);
      return;
    }

    setStatus("synthesizing", `Preparing sentence ${position}`, 45, true);
  }

  async function handlePiperPortMessage(
    port: browser.runtime.Port,
    message: PiperPortMessage,
  ): Promise<void> {
    if (message.kind === "warmup") {
      postWorkerMessage({
        kind: "warmup",
        ...piperUrls(),
      });
      return;
    }

    const workerRequestId = allocateWorkerRequestId();
    piperPortRequestOwners.set(workerRequestId, {
      port,
      requestId: message.requestId,
    });

    postWorkerMessage({
      kind: "synthesize",
      requestId: workerRequestId,
      input: message.input,
      speakerId: VOICE.speakerId,
      speed: await getSpeechSpeed(),
      ...piperUrls(),
    });
  }

  function routePiperPortWorkerMessage(
    owner: PiperPortRequestOwner,
    data: WorkerResponse,
  ): void {
    if (data.kind === "progress") {
      owner.port.postMessage({
        kind: "progress",
        requestId: owner.requestId,
        value: data.value,
        message: data.message,
      } satisfies PiperPortResponse);
      return;
    }

    if (data.kind === "output") {
      piperPortRequestOwners.delete(data.requestId);
      owner.port.postMessage({
        kind: "output",
        requestId: owner.requestId,
        input: data.input,
        file: data.file,
        duration: data.duration,
        phonemes: data.phonemes,
        phonemeIds: data.phonemeIds,
      } satisfies PiperPortResponse);
      return;
    }

    if (data.kind === "error") {
      if (data.requestId) {
        piperPortRequestOwners.delete(data.requestId);
      }
      owner.port.postMessage({
        kind: "error",
        requestId: owner.requestId,
        message: data.message,
      } satisfies PiperPortResponse);
    }
  }

  function broadcastPiperPortResponse(message: PiperPortResponse): void {
    for (const port of piperPorts) {
      port.postMessage(message);
    }
  }

  function setStatus(
    nextState: PlaybackState,
    message: string,
    progress: number,
    isPlaying: boolean,
  ): void {
    state = {
      state: nextState,
      message,
      progress,
      isPlaying,
    };
    broadcast({ kind: "status", ...state });
  }

  function isReaderUiActive(): boolean {
    return (
      state.state === "synthesizing" ||
      state.state === "playing" ||
      state.state === "paused"
    );
  }

  function broadcast(message: StatusMessage): void {
    for (const port of popupPorts) {
      port.postMessage(message);
    }
  }

  function piperUrls(): PiperUrls {
    return {
      piperPhonemizeJsUrl: extensionUrl(PIPER_RUNTIME.phonemizeJsPath),
      piperPhonemizeWasmUrl: extensionUrl(PIPER_RUNTIME.phonemizeWasmPath),
      piperPhonemizeDataUrl: extensionUrl(PIPER_RUNTIME.phonemizeDataPath),
      modelUrl: extensionUrl(VOICE.modelPath),
      modelConfigUrl: extensionUrl(VOICE.configPath),
      onnxJsUrl: extensionUrl(PIPER_RUNTIME.onnxJsPath),
      onnxWasmBaseUrl: extensionUrl(PIPER_RUNTIME.onnxWasmBasePath),
    };
  }

  function extensionUrl(path: string): string {
    return browser.runtime.getURL(path);
  }

  function allocateWorkerRequestId(): number {
    nextWorkerRequestId += 1;
    return nextWorkerRequestId;
  }

  async function getSpeechSpeed(): Promise<number> {
    const stored = await browser.storage.local.get("speechSpeed");
    const speed = stored.speechSpeed;
    return typeof speed === "number" && Number.isFinite(speed) && speed > 0
      ? speed
      : DEFAULT_SETTINGS.speechSpeed;
  }
}
