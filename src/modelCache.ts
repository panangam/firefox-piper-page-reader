import { downloadFile, listFiles } from "@huggingface/hub";
import { openDB, type DBSchema } from "idb";

export type VoiceModelInfo = {
  id: string;
  label: string;
  modelPath: string;
  configPath: string;
  modelSize: number;
  configSize: number;
  isDownloaded: boolean;
};

type CatalogVoiceModel = Omit<VoiceModelInfo, "isDownloaded">;

type CachedVoiceModel = CatalogVoiceModel & {
  modelBlob: Blob;
  configBlob: Blob;
  downloadedAt: number;
};

type PiperVoiceDB = DBSchema & {
  catalog: {
    key: string;
    value: CatalogVoiceModel;
  };
  voices: {
    key: string;
    value: CachedVoiceModel;
  };
};

export type CachedVoiceFiles = {
  id: string;
  label: string;
  modelBlob: Blob;
  configBlob: Blob;
};

export const DEFAULT_LOCAL_VOICE_ID = "en/en_US/ryan/medium/en_US-ryan-medium";
export const DEFAULT_LOCAL_VOICE = {
  id: DEFAULT_LOCAL_VOICE_ID,
  label: "en_US-ryan-medium",
  modelPath: "en/en_US/ryan/medium/en_US-ryan-medium.onnx",
  configPath: "en/en_US/ryan/medium/en_US-ryan-medium.onnx.json",
};

const DB_NAME = "piper-voice-models";
const DB_VERSION = 1;
const REPO = { type: "model" as const, name: "rhasspy/piper-voices" };
const REVISION = "v1.0.0";

export async function listVoiceModels(): Promise<VoiceModelInfo[]> {
  let catalog: CatalogVoiceModel[];
  try {
    catalog = await fetchCatalog();
  } catch {
    catalog = await (await getDb()).getAll("catalog");
  }

  if (!catalog.some((voice) => voice.id === DEFAULT_LOCAL_VOICE_ID)) {
    catalog = [
      {
        ...DEFAULT_LOCAL_VOICE,
        modelSize: 0,
        configSize: 0,
      },
      ...catalog,
    ];
  }

  const cachedIds = new Set(await getValidCachedVoiceIds());
  return catalog
    .map((voice) => ({
      ...voice,
      isDownloaded: cachedIds.has(voice.id),
    }))
    .sort((first, second) => first.label.localeCompare(second.label));
}

export async function downloadVoiceModel(id: string): Promise<CachedVoiceFiles> {
  const catalogVoice = await getCatalogVoice(id);
  if (!catalogVoice) throw new Error(`Unknown Piper voice model: ${id}`);

  const [modelBlob, configBlob] = await Promise.all([
    downloadRequiredFile(catalogVoice.modelPath),
    downloadRequiredFile(catalogVoice.configPath),
  ]);

  const cachedVoice: CachedVoiceModel = {
    ...catalogVoice,
    modelBlob,
    configBlob,
    downloadedAt: Date.now(),
  };
  await (await getDb()).put("voices", cachedVoice, id);
  return {
    id,
    label: catalogVoice.label,
    modelBlob,
    configBlob,
  };
}

export async function getCachedVoice(id: string): Promise<CachedVoiceFiles | undefined> {
  const voice = await (await getDb()).get("voices", id);
  if (!voice) return undefined;
  if (!isValidCachedVoice(voice)) return undefined;

  return {
    id: voice.id,
    label: voice.label,
    modelBlob: voice.modelBlob,
    configBlob: voice.configBlob,
  };
}

export async function deleteCachedVoice(id: string): Promise<void> {
  if (id === DEFAULT_LOCAL_VOICE_ID) {
    throw new Error("The bundled Piper voice model cannot be deleted.");
  }

  await (await getDb()).delete("voices", id);
}

export async function seedLocalVoiceIfNeeded(modelUrl: string, configUrl: string): Promise<void> {
  if (await getCachedVoice(DEFAULT_LOCAL_VOICE_ID)) return;

  const [modelResponse, configResponse] = await Promise.all([
    fetch(modelUrl),
    fetch(configUrl),
  ]);

  if (!modelResponse.ok) throw new Error(`Could not seed local Piper model from ${modelUrl}`);
  if (!configResponse.ok) throw new Error(`Could not seed local Piper config from ${configUrl}`);

  const [modelBlob, configBlob] = await Promise.all([
    modelResponse.blob(),
    configResponse.blob(),
  ]);

  await (await getDb()).put(
    "voices",
    {
      ...DEFAULT_LOCAL_VOICE,
      modelSize: modelBlob.size,
      configSize: configBlob.size,
      modelBlob,
      configBlob,
      downloadedAt: Date.now(),
    },
    DEFAULT_LOCAL_VOICE_ID,
  );

  await (await getDb()).put(
    "catalog",
    {
      ...DEFAULT_LOCAL_VOICE,
      modelSize: modelBlob.size,
      configSize: configBlob.size,
    },
    DEFAULT_LOCAL_VOICE_ID,
  );
}

async function fetchCatalog(): Promise<CatalogVoiceModel[]> {
  const db = await getDb();
  const models = new Map<string, { path: string; size: number }>();
  const configs = new Map<string, number>();

  for await (const file of listFiles({
    repo: REPO,
    revision: REVISION,
    recursive: true,
  })) {
    if (file.type !== "file") continue;
    if (file.path.endsWith(".onnx.json")) {
      configs.set(file.path.replace(/\.json$/, ""), file.size);
      continue;
    }

    if (!file.path.endsWith(".onnx")) continue;
    models.set(file.path, { path: file.path, size: file.size });
  }

  const voices: CatalogVoiceModel[] = [];
  for (const model of models.values()) {
    const configSize = configs.get(model.path);
    if (configSize === undefined) continue;
    voices.push({
      id: model.path.replace(/\.onnx$/, ""),
      label: labelForPath(model.path),
      modelPath: model.path,
      configPath: `${model.path}.json`,
      modelSize: model.size,
      configSize,
    });
  }

  if (!voices.some((voice) => voice.id === DEFAULT_LOCAL_VOICE_ID)) {
    voices.push({
      ...DEFAULT_LOCAL_VOICE,
      modelSize: 0,
      configSize: 0,
    });
  }

  const tx = db.transaction("catalog", "readwrite");
  await tx.store.clear();
  await Promise.all(voices.map((voice) => tx.store.put(voice, voice.id)));
  await tx.done;
  return voices;
}

async function getCatalogVoice(id: string): Promise<CatalogVoiceModel | undefined> {
  if (id === DEFAULT_LOCAL_VOICE_ID) {
    const cachedVoice = await getCachedVoice(id);
    return {
      ...DEFAULT_LOCAL_VOICE,
      modelSize: cachedVoice?.modelBlob.size ?? 0,
      configSize: cachedVoice?.configBlob.size ?? 0,
    };
  }

  const db = await getDb();
  const cachedCatalogVoice = await db.get("catalog", id);
  if (cachedCatalogVoice) return cachedCatalogVoice;
  await fetchCatalog();
  return db.get("catalog", id);
}

async function getValidCachedVoiceIds(): Promise<string[]> {
  const voices = await (await getDb()).getAll("voices");
  return voices.filter(isValidCachedVoice).map((voice) => voice.id);
}

async function downloadRequiredFile(path: string): Promise<Blob> {
  const downloadedBlob = await downloadFile({
    repo: REPO,
    revision: REVISION,
    path,
  });
  if (!downloadedBlob) throw new Error(`Could not download ${path} from ${REPO.name}@${REVISION}`);

  const blob = new Blob([await downloadedBlob.arrayBuffer()], {
    type: contentTypeForPath(path, downloadedBlob.type),
  });
  return blob;
}

function isValidCachedVoice(voice: CachedVoiceModel): boolean {
  return voice.modelBlob.size > 0 && voice.configBlob.size > 0;
}

function contentTypeForPath(path: string, fallback: string): string {
  if (fallback) return fallback;
  return path.endsWith(".json") ? "application/json" : "application/octet-stream";
}

async function getDb() {
  return openDB<PiperVoiceDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      db.createObjectStore("catalog");
      db.createObjectStore("voices");
    },
  });
}

function labelForPath(path: string): string {
  return path.split("/").pop()?.replace(/\.onnx$/, "") || path;
}
