/**
 * Minimal reactive state store with automatic localStorage persistence
 * for user generation parameters and UI preferences.
 */

const STORAGE_KEY = "fneo_studio_params_v2";

const DEFAULT_PERSISTED = {
  prompt: "",
  negative_prompt: "",
  width: 1024,
  height: 1024,
  steps: 25,
  cfg_scale: 7.0,
  n_iter: 1,

  // Hidden/recommended generation hints applied from model profile
  sampler_name: null,
  scheduler: null,
  distilled_cfg_scale: null,
  clip_skip: null,

  // Active LoRAs: [{ name, alias, family, weight }]
  active_loras: [],

  // UI preferences
  auto_apply_recommended: false,
  intel_collapsed: false,
};

export function normalizeModelRef(ref) {
  if (!ref) return "";
  return String(ref)
    .trim()
    .replace(/\\/g, "/")
    .replace(/\s*\[[^\]]+\]\s*$/, "")
    .toLowerCase();
}

export function isSameModel(modelObj, refStr) {
  if (!modelObj || !refStr) return false;
  if (modelObj.title === refStr || modelObj.model_name === refStr) return true;
  const target = normalizeModelRef(refStr);
  if (!target) return false;
  const titleNorm = normalizeModelRef(modelObj.title);
  const nameNorm = normalizeModelRef(modelObj.model_name);
  const fileNorm = normalizeModelRef(modelObj.filename);
  const baseName = fileNorm ? fileNorm.split("/").pop() : "";
  const targetBase = target.split("/").pop();
  return (
    titleNorm === target ||
    nameNorm === target ||
    (baseName && baseName === targetBase) ||
    titleNorm.split("/").pop() === targetBase
  );
}

export function findModelByRef(models, refStr) {
  if (!Array.isArray(models) || models.length === 0 || !refStr) return null;
  return (
    models.find((m) => m.title === refStr) ||
    models.find((m) => isSameModel(m, refStr)) ||
    null
  );
}

function loadPersisted() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("fneo_studio_params_v1");
    if (!raw) return { ...DEFAULT_PERSISTED };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PERSISTED,
      ...parsed,
      active_loras: Array.isArray(parsed.active_loras) ? parsed.active_loras : [],
    };
  } catch {
    return { ...DEFAULT_PERSISTED };
  }
}

export class Store {
  constructor() {
    const persisted = loadPersisted();
    this._state = {
      activeTab: "txt2img",
      connected: false,
      mock: false,
      forgeUrl: "http://127.0.0.1:7861",
      saveImagesOnServer: true,

      // Families metadata
      familyOrder: ["sd", "sdxl", "pony", "illustrious", "flux", "zimage"],
      families: {},

      // Models
      models: [],
      currentModel: "",
      modelFamilyFilter: "all",
      isLoadingModel: false,
      isRefreshingModels: false,
      isFetchingCivitai: false,

      // LoRAs
      loras: [],
      isRefreshingLoras: false,

      // Generation state
      isGenerating: false,
      progress: 0,
      eta: 0,
      progressLabel: "",
      livePreview: null,

      // Session gallery: [{ id, src, info, timestamp }]
      history: [],
      activeImageId: null,

      // Persisted generation parameters (modules can add keys here!)
      params: persisted,
    };

    this._listeners = new Set();
  }

  get state() {
    return this._state;
  }

  getCurrentModelObj() {
    const cur = this._state.currentModel;
    const found = findModelByRef(this._state.models, cur);
    if (found) return found;
    return this._state.models[0] || null;
  }

  getParam(key, fallback = undefined) {
    return key in this._state.params ? this._state.params[key] : fallback;
  }

  setParam(key, value) {
    if (this._state.params[key] === value) return;
    this._state = {
      ...this._state,
      params: {
        ...this._state.params,
        [key]: value,
      },
    };
    this._persist();
    this._emit("params", key);
  }

  setParams(patch) {
    this._state = {
      ...this._state,
      params: {
        ...this._state.params,
        ...patch,
      },
    };
    this._persist();
    this._emit("params", null);
  }

  patch(updates) {
    this._state = {
      ...this._state,
      ...updates,
    };
    this._emit("state", null);
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this._state.params));
    } catch {
      // Ignore storage quota errors
    }
  }

  _emit(scope, key) {
    for (const fn of this._listeners) {
      fn(this._state, scope, key);
    }
  }
}

export const store = new Store();
