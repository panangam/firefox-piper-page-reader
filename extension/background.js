const DUMMY_MESSAGE = "This is a local Piper test from the Firefox extension.";

const VOICE = {
  modelPath: "vendor/piper/models/en_US-ryan-medium.onnx",
  configPath: "vendor/piper/models/en_US-ryan-medium.onnx.json",
  speakerId: null,
};

const PIPER_RUNTIME = {
  workerPath: "vendor/piper/piper-worker.js",
  phonemizeJsPath: "vendor/piper/piper_phonemize.js",
  phonemizeWasmPath: "vendor/piper/piper_phonemize.wasm",
  phonemizeDataPath: "vendor/piper/piper_phonemize.data",
  onnxJsPath: "vendor/piper/onnx/ort.min.js",
  onnxWasmBasePath: "vendor/piper/onnx/",
};

const popupPorts = new Set();

let worker;
let activeRequestId = 0;
let currentAudio;
let currentAudioUrl;
let state = {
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
  port.postMessage({ kind: "status", ...state });

  port.onMessage.addListener((message) => {
    if (message.kind === "playDummy") {
      speak(DUMMY_MESSAGE);
      return;
    }
    if (message.kind === "stop") stopPlayback();
  });

  port.onDisconnect.addListener(() => {
    popupPorts.delete(port);
  });
});

function speak(text) {
  activeRequestId += 1;
  const requestId = activeRequestId;

  cleanupAudio();
  setStatus("synthesizing", "Starting Piper", 0, true);
  ensureWorker();

  worker.postMessage({
    kind: "synthesize",
    requestId,
    input: text,
    speakerId: VOICE.speakerId,
    ...piperUrls(),
  });
}

function stopPlayback() {
  activeRequestId += 1;
  cleanupAudio();
  setStatus("idle", "Ready", 0, false);
}

function warmPiper() {
  setStatus("loading", "Loading Piper model", 0, false);
  worker.postMessage({
    kind: "warmup",
    ...piperUrls(),
  });
}

function ensureWorker() {
  if (worker) return;

  worker = new Worker(extensionUrl(PIPER_RUNTIME.workerPath));
  worker.addEventListener("message", handleWorkerMessage);
  worker.addEventListener("error", (event) => {
    setStatus("error", event.message || "Piper worker failed", 0, false);
  });
}

function handleWorkerMessage(event) {
  const data = event.data;
  if (data.requestId && data.requestId !== activeRequestId) return;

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

function playAudioBlob(blob) {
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
  currentAudio.play().catch((error) => {
    cleanupAudio();
    setStatus(
      "error",
      error.message || "Firefox blocked audio playback",
      0,
      false,
    );
  });
}

function cleanupAudio() {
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

function setStatus(nextState, message, progress, isPlaying) {
  state = {
    state: nextState,
    message,
    progress,
    isPlaying,
  };
  broadcast({ kind: "status", ...state });
}

function broadcast(message) {
  for (const port of popupPorts) {
    port.postMessage(message);
  }
}

function piperUrls() {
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

function extensionUrl(path) {
  return browser.runtime.getURL(path);
}
