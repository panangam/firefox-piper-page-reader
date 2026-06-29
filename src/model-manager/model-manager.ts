export {};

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
  state: "downloading" | "deleting" | "ready" | "error";
  message: string;
};

type BackgroundMessage = VoiceModelsMessage | VoiceModelDownloadStatusMessage;

const refreshButton = queryElement<HTMLButtonElement>("#refresh-models");
const statusText = queryElement<HTMLElement>("#model-status");
const modelList = queryElement<HTMLElement>("#model-list");
const port = browser.runtime.connect({ name: "model-manager" });

let voiceModels: VoiceModelInfo[] = [];
let selectedVoiceModelId = "";
let downloadingModelId: string | undefined;
let deletingModelId: string | undefined;

refreshButton.addEventListener("click", () => {
  statusText.textContent = "Refreshing models";
  port.postMessage({ kind: "getVoiceModels" });
});

modelList.addEventListener("click", (event) => {
  const button = event.target instanceof HTMLButtonElement ? event.target : null;
  if (!button) return;

  const modelId = button.dataset.modelId;
  const action = button.dataset.action;
  if (!modelId) return;

  const voice = voiceModels.find((model) => model.id === modelId);
  if (!voice) return;

  if (action === "delete") {
    deletingModelId = modelId;
    statusText.textContent = `Deleting ${voice.label}`;
    renderModels();
    port.postMessage({ kind: "deleteVoiceModel", modelId });
    return;
  }

  if (voice.isDownloaded) {
    statusText.textContent = `Selecting ${voice.label}`;
    port.postMessage({ kind: "selectVoiceModel", modelId });
    return;
  }

  downloadingModelId = modelId;
  statusText.textContent = `Downloading ${voice.label}`;
  renderModels();
  port.postMessage({ kind: "downloadVoiceModel", modelId });
});

port.onMessage.addListener((message) => {
  const backgroundMessage = message as BackgroundMessage;

  if (backgroundMessage.kind === "voiceModels") {
    voiceModels = backgroundMessage.models;
    selectedVoiceModelId = backgroundMessage.selectedVoiceModelId;
    if (downloadingModelId && voiceModels.some((model) => model.id === downloadingModelId && model.isDownloaded)) {
      downloadingModelId = undefined;
    }
    if (deletingModelId && voiceModels.some((model) => model.id === deletingModelId && !model.isDownloaded)) {
      deletingModelId = undefined;
    }
    renderModels();
    statusText.textContent = `${voiceModels.length} models available`;
    return;
  }

  if (backgroundMessage.kind === "voiceModelDownloadStatus") {
    statusText.textContent = backgroundMessage.message;
    if (backgroundMessage.state !== "downloading") {
      downloadingModelId = undefined;
    }
    if (backgroundMessage.state !== "deleting") {
      deletingModelId = undefined;
    }
    if (backgroundMessage.state === "ready") {
      port.postMessage({ kind: "getVoiceModels" });
      return;
    }
    renderModels();
  }
});

port.onDisconnect.addListener(() => {
  refreshButton.disabled = true;
  modelList.querySelectorAll("button").forEach((button) => {
    button.disabled = true;
  });
  statusText.textContent = "Background disconnected";
});

port.postMessage({ kind: "getVoiceModels" });

function renderModels(): void {
  modelList.replaceChildren(...voiceModelGroups(voiceModels));
}

function voiceModelGroups(models: VoiceModelInfo[]): HTMLElement[] {
  const groups = new Map<string, VoiceModelInfo[]>();
  for (const model of models) {
    const languageRegion = languageRegionForVoiceModel(model);
    groups.set(languageRegion, [...(groups.get(languageRegion) || []), model]);
  }

  return [...groups.entries()]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([languageRegion, groupModels]) => {
      const section = document.createElement("section");
      section.className = "model-group";

      const heading = document.createElement("h2");
      heading.textContent = languageRegion;
      section.append(heading, ...groupModels.map(modelRow));
      return section;
    });
}

function modelRow(voice: VoiceModelInfo): HTMLElement {
  const row = document.createElement("div");
  row.className = "model-row";

  const details = document.createElement("div");
  const name = document.createElement("div");
  name.className = "model-name";
  name.textContent = voice.label;

  const meta = document.createElement("div");
  meta.className = "model-meta";
  meta.textContent = `${voice.isDownloaded ? "Downloaded" : "Not downloaded"}${voice.modelSize ? ` - ${formatBytes(voice.modelSize)}` : ""}`;
  details.append(name, meta);

  const action = document.createElement("button");
  action.type = "button";
  action.dataset.action = "primary";
  action.dataset.modelId = voice.id;
  action.textContent = actionLabel(voice);
  action.disabled = isBusy(voice.id) || voice.id === selectedVoiceModelId;

  const actions = document.createElement("div");
  actions.className = "model-actions";
  actions.append(action);

  if (voice.isDownloaded && voice.id !== "en/en_US/ryan/medium/en_US-ryan-medium") {
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.dataset.action = "delete";
    deleteButton.dataset.modelId = voice.id;
    deleteButton.textContent = voice.id === deletingModelId ? "Deleting" : "Delete";
    deleteButton.disabled = isBusy(voice.id);
    actions.append(deleteButton);
  }

  row.append(details, actions);
  return row;
}

function actionLabel(voice: VoiceModelInfo): string {
  if (voice.id === downloadingModelId) return "Downloading";
  if (voice.id === deletingModelId) return "Deleting";
  if (voice.id === selectedVoiceModelId) return "Active";
  return voice.isDownloaded ? "Select" : "Download";
}

function isBusy(modelId: string): boolean {
  return modelId === downloadingModelId || modelId === deletingModelId;
}

function languageRegionForVoiceModel(model: VoiceModelInfo): string {
  const pathParts = model.modelPath.split("/");
  const idParts = model.id.split("/");
  return pathParts[1] || idParts[1] || pathParts[0] || idParts[0] || "other";
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function queryElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required model manager element: ${selector}`);
  return element;
}
