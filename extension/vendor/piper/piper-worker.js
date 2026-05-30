let piperPhonemizeLoaded = false;
let ortLoaded = false;
let cachedSession = {};
let pendingSession = {};

self.addEventListener("message", (event) => {
  if (event.data.kind === "warmup") {
    warmup(event.data).catch((error) => {
      self.postMessage({
        kind: "error",
        message: error.message || String(error),
      });
    });
    return;
  }

  if (event.data.kind !== "synthesize") return;

  synthesize(event.data).catch((error) => {
    self.postMessage({
      kind: "error",
      requestId: event.data.requestId,
      message: error.message || String(error),
    });
  });
});

async function warmup(data) {
  progress(0, "Warming Piper");
  await fetchJson(data.modelConfigUrl);
  await loadSession(data);
  self.postMessage({ kind: "ready" });
}

async function synthesize(data) {
  progress(0, "Loading voice config", data.requestId);

  const modelConfig = await fetchJson(data.modelConfigUrl);
  const phonemeIds = await phonemize(data, modelConfig);
  const phonemes = mapPhonemes(modelConfig, phonemeIds);
  const pcm = await inferAudio(data, modelConfig, phonemeIds);
  const wav = pcmToWav(pcm, modelConfig.audio.sample_rate, 1);

  progress(100, "Audio ready", data.requestId);
  self.postMessage({
    kind: "output",
    requestId: data.requestId,
    input: data.input,
    file: new Blob([wav.buffer], { type: "audio/wav" }),
    duration: wav.duration,
    phonemes,
    phonemeIds,
  });
}

async function phonemize(data, modelConfig) {
  progress(10, "Loading phonemizer", data.requestId);

  if (!piperPhonemizeLoaded) {
    importScripts(data.piperPhonemizeJsUrl);
    piperPhonemizeLoaded = true;
  }

  return new Promise((resolve, reject) => {
    createPiperPhonemize({
      print: (message) => {
        try {
          resolve(JSON.parse(message).phoneme_ids);
        } catch (error) {
          reject(error);
        }
      },
      printErr: (message) => {
        if (message) progress(20, message, data.requestId);
      },
      locateFile: (url) => {
        if (url.endsWith(".wasm")) return data.piperPhonemizeWasmUrl;
        if (url.endsWith(".data")) return data.piperPhonemizeDataUrl;
        return url;
      },
    })
      .then((module) => {
        progress(25, "Phonemizing", data.requestId);
        module.callMain([
          "-l",
          modelConfig.espeak.voice,
          "--input",
          JSON.stringify([{ text: data.input }]),
          "--espeak_data",
          "/espeak-ng-data",
        ]);
      })
      .catch(reject);
  });
}

async function inferAudio(data, modelConfig, phonemeIds) {
  const session = await loadSession(data);

  const feeds = {
    input: new ort.Tensor("int64", phonemeIds, [1, phonemeIds.length]),
    input_lengths: new ort.Tensor("int64", [phonemeIds.length]),
    scales: new ort.Tensor("float32", [
      modelConfig.inference.noise_scale,
      modelConfig.inference.length_scale,
      modelConfig.inference.noise_w,
    ]),
  };

  if (
    modelConfig.speaker_id_map &&
    Object.keys(modelConfig.speaker_id_map).length
  ) {
    feeds.sid = new ort.Tensor("int64", [data.speakerId]);
  }

  progress(80, "Synthesizing", data.requestId);
  const output = await session.run(feeds);
  return output.output.data;
}

async function loadSession(data) {
  progress(45, "Loading ONNX runtime", data.requestId);

  if (!ortLoaded) {
    importScripts(data.onnxJsUrl);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = data.onnxWasmBaseUrl;
    ortLoaded = true;
  }

  const cached = cachedSession[data.modelUrl];
  if (cached) {
    progress(65, "Voice model already loaded", data.requestId);
    return cached;
  }

  if (!pendingSession[data.modelUrl]) {
    progress(60, "Loading voice model", data.requestId);
    pendingSession[data.modelUrl] = ort.InferenceSession.create(data.modelUrl);
  }

  let session;
  try {
    session = await pendingSession[data.modelUrl];
  } catch (error) {
    delete pendingSession[data.modelUrl];
    throw new Error(
      `Could not load the Piper voice model. Download it into extension/vendor/piper/models first. ${error.message || error}`,
    );
  }

  if (Object.keys(cachedSession).length && !cachedSession[data.modelUrl]) {
    cachedSession = {};
  }
  cachedSession[data.modelUrl] = session;
  delete pendingSession[data.modelUrl];
  return session;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Could not load ${url}. Download the Piper model and JSON into extension/vendor/piper/models first.`,
    );
  }
  return response.json();
}

function mapPhonemes(modelConfig, phonemeIds) {
  const idPhonemeMap = Object.fromEntries(
    Object.entries(modelConfig.phoneme_id_map).map(([phoneme, ids]) => [
      ids[0],
      phoneme,
    ]),
  );
  return phonemeIds.map((id) => idPhonemeMap[id]);
}

function pcmToWav(pcm, sampleRate, numChannels) {
  const headerLength = 44;
  const view = new DataView(
    new ArrayBuffer(pcm.length * numChannels * 2 + headerLength),
  );

  view.setUint32(0, 0x46464952, true);
  view.setUint32(4, view.buffer.byteLength - 8, true);
  view.setUint32(8, 0x45564157, true);
  view.setUint32(12, 0x20746d66, true);
  view.setUint32(16, 0x10, true);
  view.setUint16(20, 0x0001, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, numChannels * 2 * sampleRate, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x61746164, true);
  view.setUint32(40, 2 * pcm.length, true);

  let offset = headerLength;
  for (const sample of pcm) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(
      offset,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true,
    );
    offset += 2;
  }

  return {
    buffer: view.buffer,
    duration: Math.floor((pcm.length / (sampleRate * numChannels)) * 1000),
  };
}

function progress(value, message, requestId) {
  self.postMessage({ kind: "progress", requestId, value, message });
}
