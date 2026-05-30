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

const playButton = document.querySelector("#play");
const stopButton = document.querySelector("#stop");
const progress = document.querySelector("#progress");
const statusText = document.querySelector("#status");
const messageText = document.querySelector("#message");

let worker;
let currentAudio;
let currentAudioUrl;

messageText.textContent = DUMMY_MESSAGE;

playButton.addEventListener("click", () => {
  speak(DUMMY_MESSAGE).catch((error) => {
    setBusy(false);
    setStatus(error.message || String(error));
  });
});

stopButton.addEventListener("click", stopPlayback);

async function speak(text) {
  stopPlayback();
  setBusy(true);
  setStatus("Starting Piper");
  progress.value = 0;

  worker = new Worker(extensionUrl(PIPER_RUNTIME.workerPath));
  worker.addEventListener("message", handleWorkerMessage);
  worker.addEventListener("error", (event) => {
    setBusy(false);
    setStatus(event.message || "Piper worker failed");
  });

  worker.postMessage({
    kind: "synthesize",
    input: text,
    speakerId: VOICE.speakerId,
    piperPhonemizeJsUrl: extensionUrl(PIPER_RUNTIME.phonemizeJsPath),
    piperPhonemizeWasmUrl: extensionUrl(PIPER_RUNTIME.phonemizeWasmPath),
    piperPhonemizeDataUrl: extensionUrl(PIPER_RUNTIME.phonemizeDataPath),
    modelUrl: extensionUrl(VOICE.modelPath),
    modelConfigUrl: extensionUrl(VOICE.configPath),
    onnxJsUrl: extensionUrl(PIPER_RUNTIME.onnxJsPath),
    onnxWasmBaseUrl: extensionUrl(PIPER_RUNTIME.onnxWasmBasePath),
  });
}

function handleWorkerMessage(event) {
  const data = event.data;

  if (data.kind === "progress") {
    progress.value = data.value;
    setStatus(data.message || `Loading ${data.value}%`);
    return;
  }

  if (data.kind === "output") {
    playAudioBlob(data.file);
    return;
  }

  if (data.kind === "error") {
    setBusy(false);
    setStatus(data.message);
  }
}

function playAudioBlob(blob) {
  cleanupAudio();
  currentAudioUrl = URL.createObjectURL(blob);
  currentAudio = new Audio(currentAudioUrl);
  currentAudio.addEventListener("ended", () => {
    cleanupAudio();
    setBusy(false);
    progress.value = 100;
    setStatus("Done");
  });
  currentAudio.addEventListener("error", () => {
    cleanupAudio();
    setBusy(false);
    setStatus("Could not play Piper audio");
  });

  setStatus("Playing");
  currentAudio.play().catch((error) => {
    cleanupAudio();
    setBusy(false);
    setStatus(error.message || "Firefox blocked audio playback");
  });
}

function stopPlayback() {
  if (worker) {
    worker.terminate();
    worker = undefined;
  }
  cleanupAudio();
  setBusy(false);
  progress.value = 0;
  setStatus("Ready");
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

function setBusy(isBusy) {
  playButton.disabled = isBusy;
  stopButton.disabled = !isBusy;
}

function setStatus(message) {
  statusText.textContent = message;
}

function extensionUrl(path) {
  return browser.runtime.getURL(path);
}
