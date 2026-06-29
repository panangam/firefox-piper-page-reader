import {
  DEFAULT_LOCAL_VOICE_ID,
  deleteCachedVoice,
  downloadVoiceModel,
  getCachedVoice,
  listVoiceModels,
  seedLocalVoiceIfNeeded,
  type CachedVoiceFiles,
  type VoiceModelInfo,
} from "./modelCache";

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

  type VoiceModelsMessage = {
    kind: "voiceModels";
    models: VoiceModelInfo[];
    selectedVoiceModelId: string;
  };

  type VoiceModelDownloadStatusMessage = {
    kind: "voiceModelDownloadStatus";
    modelId: string;
    state: "downloading" | "deleting" | "ready" | "error";
    message: string;
  };

  type PopupMessage =
    | { kind: "togglePlayPause" }
    | { kind: "nextSentence" }
    | { kind: "previousSentence" }
    | { kind: "stopReading" }
    | { kind: "getReadingStatus" }
    | { kind: "getVoiceModels" }
    | { kind: "downloadVoiceModel"; modelId: string }
    | { kind: "deleteVoiceModel"; modelId: string }
    | { kind: "selectVoiceModel"; modelId: string }
    | { kind: "openVoiceModelManager" };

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

  type ActiveVoiceObjectUrls = {
    voiceId: string;
    modelUrl: string;
    modelConfigUrl: string;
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
    selectedVoiceModelId: DEFAULT_LOCAL_VOICE_ID,
  };

  const popupPorts = new Set<browser.runtime.Port>();
  const voiceModelPorts = new Set<browser.runtime.Port>();
  const piperPorts = new Set<browser.runtime.Port>();
  const piperPortRequestOwners = new Map<number, PiperPortRequestOwner>();

  let worker: Worker | undefined;
  let activeVoiceObjectUrls: ActiveVoiceObjectUrls | undefined;
  let nextWorkerRequestId = 0;
  let state: Omit<StatusMessage, "kind"> = {
    state: "idle",
    message: "Ready",
    progress: 0,
    isPlaying: false,
  };

  ensureWorker();
  const piperStartup = initializePiper();
  void piperStartup
    .then(() => warmPiper())
    .catch((error) => {
      setStatus("error", errorMessage(error), 0, false);
    });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name === "popup") {
      connectPopup(port);
      return;
    }

    if (port.name === "model-manager") {
      connectModelManager(port);
      return;
    }

    if (port.name === "piper-client") {
      connectPiperClient(port);
    }
  });

  function connectPopup(port: browser.runtime.Port): void {
    popupPorts.add(port);
    voiceModelPorts.add(port);
    port.postMessage({ kind: "status", ...state } satisfies StatusMessage);
    void sendVoiceModels(port);
    void routePopupCommand({ kind: "getReadingStatus" });

    port.onMessage.addListener((message) => {
      void routePopupCommand(message as PopupMessage, port);
    });

    port.onDisconnect.addListener(() => {
      popupPorts.delete(port);
      voiceModelPorts.delete(port);
    });
  }

  function connectModelManager(port: browser.runtime.Port): void {
    voiceModelPorts.add(port);
    void sendVoiceModels(port);

    port.onMessage.addListener((message) => {
      void routePopupCommand(message as PopupMessage, port);
    });

    port.onDisconnect.addListener(() => {
      voiceModelPorts.delete(port);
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

  async function initializePiper(): Promise<void> {
    await ensureStoredSettings();
    await seedLocalVoiceIfNeeded(
      extensionUrl(VOICE.modelPath),
      extensionUrl(VOICE.configPath),
    );
  }

  async function warmPiper(): Promise<void> {
    setStatus("loading", "Loading Piper model", 0, false);
    postWorkerMessage({
      kind: "warmup",
      ...(await piperUrls()),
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

    if (typeof storedSettings.selectedVoiceModelId !== "string") {
      nextSettings.selectedVoiceModelId = DEFAULT_SETTINGS.selectedVoiceModelId;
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

  async function routePopupCommand(
    message: PopupMessage,
    port?: browser.runtime.Port,
  ): Promise<void> {
    if (
      message.kind === "getVoiceModels" ||
      message.kind === "downloadVoiceModel" ||
      message.kind === "deleteVoiceModel" ||
      message.kind === "selectVoiceModel" ||
      message.kind === "openVoiceModelManager"
    ) {
      await routeVoiceModelCommand(message, port);
      return;
    }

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
      setStatus(
        "error",
        errorMessage(error) || "Could not control reader on this page",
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
        ...(await piperUrls()),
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
      ...(await piperUrls()),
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

  async function piperUrls(): Promise<PiperUrls> {
    const voice = await getActiveCachedVoice();
    if (activeVoiceObjectUrls?.voiceId !== voice.id) {
      revokeActiveVoiceObjectUrls();
      activeVoiceObjectUrls = {
        voiceId: voice.id,
        modelUrl: URL.createObjectURL(voice.modelBlob),
        modelConfigUrl: URL.createObjectURL(voice.configBlob),
      };
    }

    if (!activeVoiceObjectUrls) {
      throw new Error("Could not create Piper voice object URLs.");
    }

    return {
      piperPhonemizeJsUrl: extensionUrl(PIPER_RUNTIME.phonemizeJsPath),
      piperPhonemizeWasmUrl: extensionUrl(PIPER_RUNTIME.phonemizeWasmPath),
      piperPhonemizeDataUrl: extensionUrl(PIPER_RUNTIME.phonemizeDataPath),
      modelUrl: activeVoiceObjectUrls.modelUrl,
      modelConfigUrl: activeVoiceObjectUrls.modelConfigUrl,
      onnxJsUrl: extensionUrl(PIPER_RUNTIME.onnxJsPath),
      onnxWasmBaseUrl: extensionUrl(PIPER_RUNTIME.onnxWasmBasePath),
    };
  }

  async function routeVoiceModelCommand(
    message: Extract<
      PopupMessage,
      | { kind: "getVoiceModels" }
      | { kind: "downloadVoiceModel"; modelId: string }
      | { kind: "deleteVoiceModel"; modelId: string }
      | { kind: "selectVoiceModel"; modelId: string }
      | { kind: "openVoiceModelManager" }
    >,
    port?: browser.runtime.Port,
  ): Promise<void> {
    if (message.kind === "getVoiceModels") {
      await sendVoiceModels(port);
      return;
    }

    if (message.kind === "openVoiceModelManager") {
      await openVoiceModelManager();
      return;
    }

    if (message.kind === "deleteVoiceModel") {
      await deleteVoiceModel(message.modelId, port);
      return;
    }

    if (message.kind === "selectVoiceModel") {
      try {
        await selectVoiceModel(message.modelId);
        await sendVoiceModels(port);
        await warmPiper();
      } catch (error) {
        postVoiceModelDownloadStatus(port, {
          kind: "voiceModelDownloadStatus",
          modelId: message.modelId,
          state: "error",
          message: errorMessage(error),
        });
      }
      return;
    }

    postVoiceModelDownloadStatus(port, {
      kind: "voiceModelDownloadStatus",
      modelId: message.modelId,
      state: "downloading",
      message: "Downloading voice model",
    });

    try {
      await downloadVoiceModel(message.modelId);
      await selectVoiceModel(message.modelId);
      postVoiceModelDownloadStatus(port, {
        kind: "voiceModelDownloadStatus",
        modelId: message.modelId,
        state: "ready",
        message: "Voice model downloaded",
      });
      await sendVoiceModels(port);
      await warmPiper();
    } catch (error) {
      postVoiceModelDownloadStatus(port, {
        kind: "voiceModelDownloadStatus",
        modelId: message.modelId,
        state: "error",
        message: errorMessage(error),
      });
    }
  }

  async function deleteVoiceModel(
    modelId: string,
    port?: browser.runtime.Port,
  ): Promise<void> {
    postVoiceModelDownloadStatus(port, {
      kind: "voiceModelDownloadStatus",
      modelId,
      state: "deleting",
      message: "Deleting voice model",
    });

    try {
      const wasSelected = (await getSelectedVoiceModelId()) === modelId;
      await deleteCachedVoice(modelId);
      if (wasSelected) {
        await browser.storage.local.set({ selectedVoiceModelId: DEFAULT_LOCAL_VOICE_ID });
        revokeActiveVoiceObjectUrls();
        await warmPiper();
      }

      postVoiceModelDownloadStatus(port, {
        kind: "voiceModelDownloadStatus",
        modelId,
        state: "ready",
        message: "Voice model deleted",
      });
      await sendVoiceModels(port);
    } catch (error) {
      postVoiceModelDownloadStatus(port, {
        kind: "voiceModelDownloadStatus",
        modelId,
        state: "error",
        message: errorMessage(error),
      });
    }
  }

  async function sendVoiceModels(port?: browser.runtime.Port): Promise<void> {
    await piperStartup.catch(() => undefined);
    const message = {
      kind: "voiceModels",
      models: await listVoiceModels(),
      selectedVoiceModelId: await getSelectedVoiceModelId(),
    } satisfies VoiceModelsMessage;

    if (port) {
      port.postMessage(message);
      return;
    }

    for (const voiceModelPort of voiceModelPorts) {
      voiceModelPort.postMessage(message);
    }
  }

  function postVoiceModelDownloadStatus(
    port: browser.runtime.Port | undefined,
    message: VoiceModelDownloadStatusMessage,
  ): void {
    if (port) {
      port.postMessage(message);
      return;
    }

    for (const voiceModelPort of voiceModelPorts) {
      voiceModelPort.postMessage(message);
    }
  }

  async function openVoiceModelManager(): Promise<void> {
    await browser.windows.create({
      url: extensionUrl("model-manager/model-manager.html"),
      type: "popup",
      width: 720,
      height: 640,
    });
  }

  async function selectVoiceModel(modelId: string): Promise<void> {
    const voice = await getCachedVoice(modelId);
    if (!voice) throw new Error("Download this voice model before selecting it.");

    await browser.storage.local.set({ selectedVoiceModelId: modelId });
  }

  async function getActiveCachedVoice(): Promise<CachedVoiceFiles> {
    await piperStartup.catch(() => undefined);
    const selectedVoice = await getCachedVoice(await getSelectedVoiceModelId());
    if (selectedVoice) return selectedVoice;

    const fallbackVoice = await getCachedVoice(DEFAULT_LOCAL_VOICE_ID);
    if (!fallbackVoice) {
      throw new Error("The bundled Piper voice model has not been cached yet.");
    }

    await browser.storage.local.set({ selectedVoiceModelId: DEFAULT_LOCAL_VOICE_ID });
    return fallbackVoice;
  }

  async function getSelectedVoiceModelId(): Promise<string> {
    const stored = await browser.storage.local.get("selectedVoiceModelId");
    return typeof stored.selectedVoiceModelId === "string"
      ? stored.selectedVoiceModelId
      : DEFAULT_SETTINGS.selectedVoiceModelId;
  }

  function revokeActiveVoiceObjectUrls(): void {
    if (!activeVoiceObjectUrls) return;
    URL.revokeObjectURL(activeVoiceObjectUrls.modelUrl);
    URL.revokeObjectURL(activeVoiceObjectUrls.modelConfigUrl);
    activeVoiceObjectUrls = undefined;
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

  function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
