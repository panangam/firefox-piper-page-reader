let piperPhonemizeLoaded = false;
let ortLoaded = false;
let cachedSession = {};

self.addEventListener("message", (event) => {
  if (event.data.kind !== "synthesize") return;

  synthesize(event.data).catch((error) => {
    self.postMessage({
      kind: "error",
      message: error.message || String(error),
    });
  });
});

async function synthesize(data) {
  progress(0, "Loading voice config");

  const modelConfig = await fetchJson(data.modelConfigUrl);
  const phonemeIds = await phonemize(data, modelConfig);
  const phonemes = mapPhonemes(modelConfig, phonemeIds);
  const pcm = await inferAudio(data, modelConfig, phonemeIds);
  const wav = pcmToWav(pcm, modelConfig.audio.sample_rate, 1);

  progress(100, "Audio ready");
  self.postMessage({
    kind: "output",
    input: data.input,
    file: new Blob([wav.buffer], { type: "audio/wav" }),
    duration: wav.duration,
    phonemes,
    phonemeIds,
  });
}

async function phonemize(data, modelConfig) {
  progress(10, "Loading phonemizer");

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
        if (message) self.postMessage({ kind: "progress", value: 20, message });
      },
      locateFile: (url) => {
        if (url.endsWith(".wasm")) return data.piperPhonemizeWasmUrl;
        if (url.endsWith(".data")) return data.piperPhonemizeDataUrl;
        return url;
      },
    })
      .then((module) => {
        progress(25, "Phonemizing");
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
  progress(45, "Loading ONNX runtime");

  if (!ortLoaded) {
    importScripts(data.onnxJsUrl);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = data.onnxWasmBaseUrl;
    ortLoaded = true;
  }

  progress(60, "Loading voice model");
  let session = cachedSession[data.modelUrl];
  if (!session) {
    try {
      session = await ort.InferenceSession.create(data.modelUrl);
    } catch (error) {
      throw new Error(
        `Could not load the Piper voice model. Download it into extension/vendor/piper/models first. ${error.message || error}`,
      );
    }
  }
  if (Object.keys(cachedSession).length && !cachedSession[data.modelUrl]) {
    cachedSession = {};
  }
  cachedSession[data.modelUrl] = session;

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

  progress(80, "Synthesizing");
  const output = await session.run(feeds);
  return output.output.data;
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

function progress(value, message) {
  self.postMessage({ kind: "progress", value, message });
}
