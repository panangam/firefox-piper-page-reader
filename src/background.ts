{
  type PlaybackState = "idle" | "loading" | "ready" | "synthesizing" | "playing" | "error";

  type StatusMessage = {
    kind: "status";
    state: PlaybackState;
    message: string;
    progress: number;
    isPlaying: boolean;
  };

  type PopupMessage = { kind: "playDummy" } | { kind: "stop" };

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
    | ({ kind: "synthesize"; requestId: number; input: string; speakerId: number | null } & PiperUrls);

  type WorkerResponse =
    | { kind: "progress"; requestId?: number; value: number; message?: string }
    | { kind: "ready" }
    | { kind: "output"; requestId: number; file: Blob }
    | { kind: "error"; requestId?: number; message: string };

  const DUMMY_MESSAGE = "This is a local Piper test from the Firefox extension.";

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

  const popupPorts = new Set<browser.runtime.Port>();

  let worker: Worker | undefined;
  let activeRequestId = 0;
  let currentAudio: HTMLAudioElement | undefined;
  let currentAudioUrl: string | undefined;
  let state: Omit<StatusMessage, "kind"> = {
    state: "idle",
    message: "Ready",
    progress: 0,
    isPlaying: false,
  };

  ensureWorker();
  warmPiper();

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== "popup") return;

    popupPorts.add(port);
    port.postMessage({ kind: "status", ...state } satisfies StatusMessage);

    port.onMessage.addListener((message) => {
      const popupMessage = message as PopupMessage;
      if (popupMessage.kind === "playDummy") {
        speak(DUMMY_MESSAGE);
        return;
      }
      if (popupMessage.kind === "stop") stopPlayback();
    });

    port.onDisconnect.addListener(() => {
      popupPorts.delete(port);
    });
  });

  function speak(text: string): void {
    activeRequestId += 1;
    const requestId = activeRequestId;

    cleanupAudio();
    setStatus("synthesizing", "Starting Piper", 0, true);
    ensureWorker();

    postWorkerMessage({
      kind: "synthesize",
      requestId,
      input: text,
      speakerId: VOICE.speakerId,
      ...piperUrls(),
    });
  }

  function stopPlayback(): void {
    activeRequestId += 1;
    cleanupAudio();
    setStatus("idle", "Ready", 0, false);
  }

  function warmPiper(): void {
    setStatus("loading", "Loading Piper model", 0, false);
    postWorkerMessage({
      kind: "warmup",
      ...piperUrls(),
    });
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
    if ("requestId" in data && data.requestId && data.requestId !== activeRequestId) return;

    if (data.kind === "progress") {
      setStatus(
        data.requestId ? "synthesizing" : "loading",
        data.message || `Loading ${data.value}%`,
        data.value,
        Boolean(data.requestId),
      );
      return;
    }

    if (data.kind === "ready") {
      setStatus("ready", "Piper ready", 100, false);
      return;
    }

    if (data.kind === "output") {
      playAudioBlob(data.file);
      return;
    }

    if (data.kind === "error") {
      setStatus("error", data.message, 0, false);
    }
  }

  function playAudioBlob(blob: Blob): void {
    cleanupAudio();
    currentAudioUrl = URL.createObjectURL(blob);
    currentAudio = new Audio(currentAudioUrl);
    currentAudio.addEventListener("ended", () => {
      cleanupAudio();
      setStatus("ready", "Done", 100, false);
    });
    currentAudio.addEventListener("error", () => {
      cleanupAudio();
      setStatus("error", "Could not play Piper audio", 0, false);
    });

    setStatus("playing", "Playing", 100, true);
    currentAudio.play().catch((error: Error) => {
      cleanupAudio();
      setStatus(
        "error",
        error.message || "Firefox blocked audio playback",
        0,
        false,
      );
    });
  }

  function cleanupAudio(): void {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.removeAttribute("src");
      currentAudio.load();
      currentAudio = undefined;
    }
    if (currentAudioUrl) {
      URL.revokeObjectURL(currentAudioUrl);
      currentAudioUrl = undefined;
    }
  }

  function setStatus(nextState: PlaybackState, message: string, progress: number, isPlaying: boolean): void {
    state = {
      state: nextState,
      message,
      progress,
      isPlaying,
    };
    broadcast({ kind: "status", ...state });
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
}
