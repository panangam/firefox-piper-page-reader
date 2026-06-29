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

type VoiceModelInfo = {
    id: string;
    label: string;
    modelPath: string;
    configPath: string;
    modelSize: number;
    configSize: number;
    isDownloaded: boolean;
  };

type VoiceModelsMessage = {
    kind: "voiceModels";
    models: VoiceModelInfo[];
    selectedVoiceModelId: string;
  };

type VoiceModelDownloadStatusMessage = {
    kind: "voiceModelDownloadStatus";
    modelId: string;
    state: "downloading" | "ready" | "error";
    message: string;
  };

type BackgroundMessage =
    | StatusMessage
    | VoiceModelsMessage
    | VoiceModelDownloadStatusMessage;

const previousButton = queryElement<HTMLButtonElement>("#previous");
  const playPauseButton = queryElement<HTMLButtonElement>("#play-pause");
  const nextButton = queryElement<HTMLButtonElement>("#next");
  const stopButton = queryElement<HTMLButtonElement>("#stop");
  const speechSpeedInput = queryElement<HTMLInputElement>("#speech-speed");
  const playbackSpeedInput = queryElement<HTMLInputElement>("#playback-speed");
  const voiceModelSelect = queryElement<HTMLSelectElement>("#voice-model");
  const refreshVoicesButton = queryElement<HTMLButtonElement>("#refresh-voices");
  const downloadVoiceButton = queryElement<HTMLButtonElement>("#download-voice");
  const debugHighlightExtractedTextInput = queryElement<HTMLInputElement>(
    "#debug-highlight-extracted-text",
  );
  const statusText = queryElement<HTMLElement>("#status");
  const voiceStatusText = queryElement<HTMLElement>("#voice-status");

  const DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY = "debugHighlightExtractedText";
  const SPEECH_SPEED_KEY = "speechSpeed";
  const PLAYBACK_SPEED_KEY = "playbackSpeed";
  const DEFAULT_SPEED = 1;
  const port = browser.runtime.connect({ name: "popup" });
  let voiceModels: VoiceModelInfo[] = [];
  let selectedVoiceModelId = "";

  void initializeSettings();
  port.postMessage({ kind: "getVoiceModels" });

  previousButton.addEventListener("click", () => {
    port.postMessage({ kind: "previousSentence" });
  });

  playPauseButton.addEventListener("click", () => {
    port.postMessage({ kind: "togglePlayPause" });
  });

  nextButton.addEventListener("click", () => {
    port.postMessage({ kind: "nextSentence" });
  });

  stopButton.addEventListener("click", () => {
    port.postMessage({ kind: "stopReading" });
  });

  debugHighlightExtractedTextInput.addEventListener("change", () => {
    void setDebugHighlightExtractedText(debugHighlightExtractedTextInput.checked);
  });

  speechSpeedInput.addEventListener("change", () => {
    void setSpeedSetting(SPEECH_SPEED_KEY, speechSpeedInput);
  });

  playbackSpeedInput.addEventListener("change", () => {
    void setSpeedSetting(PLAYBACK_SPEED_KEY, playbackSpeedInput);
  });

  voiceModelSelect.addEventListener("change", () => {
    const voice = selectedVoiceModel();
    if (!voice) return;

    updateDownloadButton();
    if (!voice.isDownloaded) {
      renderVoiceStatus("Download this voice model before selecting it.");
      return;
    }

    port.postMessage({
      kind: "selectVoiceModel",
      modelId: voice.id,
    });
    renderVoiceStatus(`Selected ${voice.label}`);
  });

  refreshVoicesButton.addEventListener("click", () => {
    renderVoiceStatus("Refreshing voices");
    port.postMessage({ kind: "getVoiceModels" });
  });

  downloadVoiceButton.addEventListener("click", () => {
    const voice = selectedVoiceModel();
    if (!voice) return;

    downloadVoiceButton.disabled = true;
    renderVoiceStatus(`Downloading ${voice.label}`);
    port.postMessage({
      kind: "downloadVoiceModel",
      modelId: voice.id,
    });
  });

  port.onMessage.addListener((message) => {
    const backgroundMessage = message as BackgroundMessage;
    if (backgroundMessage.kind === "status") {
      renderStatus(backgroundMessage);
      return;
    }

    if (backgroundMessage.kind === "voiceModels") {
      renderVoiceModels(backgroundMessage);
      return;
    }

    if (backgroundMessage.kind === "voiceModelDownloadStatus") {
      renderVoiceModelDownloadStatus(backgroundMessage);
    }
  });

  port.onDisconnect.addListener(() => {
    setControlsDisabled(true);
    setVoiceControlsDisabled(true);
    statusText.textContent = "Background disconnected";
  });

  function renderStatus(status: StatusMessage): void {
    const isReaderActive =
      status.state === "synthesizing" ||
      status.state === "playing" ||
      status.state === "paused";
    const isLoading = status.state === "loading";
    const isError = status.state === "error";

    playPauseButton.textContent = status.isPlaying ? "Pause" : "Play";
    playPauseButton.setAttribute(
      "aria-label",
      status.isPlaying ? "Pause" : "Play",
    );

    previousButton.disabled = isLoading;
    playPauseButton.disabled = isLoading;
    nextButton.disabled = isLoading;
    stopButton.disabled = !isReaderActive && !isError;
    statusText.textContent = status.message || "Ready";
  }

  function renderVoiceModels(message: VoiceModelsMessage): void {
    voiceModels = message.models;
    selectedVoiceModelId = message.selectedVoiceModelId;

    voiceModelSelect.replaceChildren(...voiceModelGroups(voiceModels));

    voiceModelSelect.value = selectedVoiceModelId;
    if (!selectedVoiceModel()) {
      voiceModelSelect.selectedIndex = 0;
    }
    updateDownloadButton();
    renderVoiceStatus(`${voiceModels.length} voices available`);
  }

  function renderVoiceModelDownloadStatus(
    message: VoiceModelDownloadStatusMessage,
  ): void {
    renderVoiceStatus(message.message);

    if (message.state === "downloading") {
      downloadVoiceButton.disabled = true;
      return;
    }

    if (message.state === "ready") {
      port.postMessage({ kind: "getVoiceModels" });
      return;
    }

    updateDownloadButton();
  }

  function renderVoiceStatus(message: string): void {
    voiceStatusText.textContent = message;
  }

  function setControlsDisabled(disabled: boolean): void {
    previousButton.disabled = disabled;
    playPauseButton.disabled = disabled;
    nextButton.disabled = disabled;
    stopButton.disabled = disabled;
  }

  function setVoiceControlsDisabled(disabled: boolean): void {
    voiceModelSelect.disabled = disabled;
    refreshVoicesButton.disabled = disabled;
    downloadVoiceButton.disabled = disabled;
  }

  async function initializeSettings(): Promise<void> {
    const stored = await browser.storage.local.get([
      DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY,
      SPEECH_SPEED_KEY,
      PLAYBACK_SPEED_KEY,
    ]);
    debugHighlightExtractedTextInput.checked =
      typeof stored[DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY] === "boolean"
        ? stored[DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY]
        : true;
    speechSpeedInput.value =
      typeof stored[SPEECH_SPEED_KEY] === "number"
        ? String(stored[SPEECH_SPEED_KEY])
        : String(DEFAULT_SPEED);
    playbackSpeedInput.value =
      typeof stored[PLAYBACK_SPEED_KEY] === "number"
        ? String(stored[PLAYBACK_SPEED_KEY])
        : String(DEFAULT_SPEED);
  }

  async function setDebugHighlightExtractedText(enabled: boolean): Promise<void> {
    await browser.storage.local.set({
      [DEBUG_HIGHLIGHT_EXTRACTED_TEXT_KEY]: enabled,
    });
  }

  async function setSpeedSetting(
    storageKey: string,
    input: HTMLInputElement,
  ): Promise<void> {
    const speed = parseSpeed(input.value);
    input.value = String(speed);

    await browser.storage.local.set({
      [storageKey]: speed,
    });
  }

  function parseSpeed(value: string): number {
    const speed = Number(value);
    return Number.isFinite(speed) && speed > 0 ? speed : DEFAULT_SPEED;
  }

  function selectedVoiceModel(): VoiceModelInfo | undefined {
    return voiceModels.find((voice) => voice.id === voiceModelSelect.value);
  }

  function voiceModelGroups(models: VoiceModelInfo[]): HTMLOptGroupElement[] {
    const groups = new Map<string, VoiceModelInfo[]>();
    for (const model of models) {
      const languageRegion = languageRegionForVoiceModel(model);
      groups.set(languageRegion, [...(groups.get(languageRegion) || []), model]);
    }

    return [...groups.entries()]
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([language, groupModels]) => {
        const optgroup = document.createElement("optgroup");
        optgroup.label = language;
        optgroup.append(
          ...groupModels.map((voice) => {
            const option = document.createElement("option");
            option.value = voice.id;
            option.textContent = voiceModelOptionLabel(voice);
            return option;
          }),
        );
        return optgroup;
      });
  }

  function languageRegionForVoiceModel(model: VoiceModelInfo): string {
    const pathParts = model.modelPath.split("/");
    const idParts = model.id.split("/");
    return pathParts[1] || idParts[1] || pathParts[0] || idParts[0] || "other";
  }

  function voiceModelOptionLabel(voice: VoiceModelInfo): string {
    return `${voice.label}${voice.isDownloaded ? " (downloaded)" : ""}${voice.modelSize ? ` - ${formatBytes(voice.modelSize)}` : ""}`;
  }

  function updateDownloadButton(): void {
    const voice = selectedVoiceModel();
    downloadVoiceButton.disabled = !voice || voice.isDownloaded;
  }

  function formatBytes(bytes: number): string {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function queryElement<T extends Element>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Missing required popup element: ${selector}`);
    return element;
  }
