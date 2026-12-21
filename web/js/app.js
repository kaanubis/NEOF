/**
 * FNEO Studio — Main Application Controller
 */

import { api } from "./api.js";
import { store, findModelByRef } from "./store.js";
import { registry } from "./registry.js";
import { registerAllModules } from "./modules/index.js";
import { openSettingsModal } from "./modules/settings_modal.js";
import { isLoraCompatibleWithModel } from "./modules/lora_panel.js";

const tabNavEl = document.getElementById("tab-nav");
const controlsSlotEl = document.getElementById("controls-slot");
const stageSlotEl = document.getElementById("stage-slot");
const statusWrapEl = document.getElementById("connection-status");
const statusTextEl = document.getElementById("status-text");
const btnSettingsEl = document.getElementById("btn-open-settings");
const btnGenerateEl = document.getElementById("btn-generate");
const btnInterruptEl = document.getElementById("btn-interrupt");
const progressWrapEl = document.getElementById("progress-wrap");
const progressLabelEl = document.getElementById("progress-label");
const progressEtaEl = document.getElementById("progress-eta");
const progressFillEl = document.getElementById("progress-fill");
const toastContainerEl = document.getElementById("toast-container");

let mountedInstances = [];
let pollTimer = null;

function toast(message, variant = "info") {
  const el = document.createElement("div");
  el.className = `toast ${variant === "error" ? "is-error" : variant === "ok" ? "is-ok" : ""}`;
  el.textContent = message;
  toastContainerEl.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

function formatEta(seconds) {
  if (!seconds || seconds <= 0) return "";
  if (seconds < 60) return `${Math.ceil(seconds)}с`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds % 60);
  return `${m}м ${s}с`;
}

function makeTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function resolveCanonicalModelTitle(models, preferredRef, fallbackRef) {
  const fromPreferred = findModelByRef(models, preferredRef);
  if (fromPreferred) return fromPreferred.title;
  const fromFallback = findModelByRef(models, fallbackRef);
  if (fromFallback) return fromFallback.title;
  return (models[0] && models[0].title) || preferredRef || fallbackRef || "";
}

const actions = {
  async checkHealthAndInit() {
    try {
      const health = await api.getHealth();
      const wasConnected = store.state.connected;

      // Never overwrite an already-selected model during periodic health polling
      const patch = {
        connected: Boolean(health.connected),
        mock: Boolean(health.mock),
        forgeUrl: health.forge_url || store.state.forgeUrl,
        saveImagesOnServer:
          health.save_images_on_server != null
            ? Boolean(health.save_images_on_server)
            : store.state.saveImagesOnServer,
      };
      if (!store.state.currentModel && health.current_model) {
        patch.currentModel = resolveCanonicalModelTitle(
          store.state.models,
          health.current_model,
          ""
        );
      }

      store.patch(patch);

      if (health.connected && (!wasConnected || store.state.models.length === 0)) {
        await actions.loadCatalog();
      }
    } catch {
      store.patch({ connected: false });
    }
  },

  async loadCatalog() {
    try {
      const [familiesResp, models, options, loras] = await Promise.all([
        api.getFamilies().catch(() => null),
        api.getModels(),
        api.getOptions(),
        api.getLoras().catch(() => []),
      ]);
      const list = Array.isArray(models) ? models : [];
      const serverModel = options && options.sd_model_checkpoint;
      const current = resolveCanonicalModelTitle(list, store.state.currentModel, serverModel);

      store.patch({
        familyOrder: (familiesResp && familiesResp.order) || store.state.familyOrder,
        families: (familiesResp && familiesResp.profiles) || store.state.families,
        models: list,
        currentModel: current,
        loras: Array.isArray(loras) ? loras : [],
      });
    } catch (err) {
      toast(`Не удалось загрузить каталог моделей: ${err.message}`, "error");
    }
  },

  async loadModels() {
    try {
      const [models, options] = await Promise.all([api.getModels(), api.getOptions()]);
      const list = Array.isArray(models) ? models : [];
      const serverModel = options && options.sd_model_checkpoint;
      // Preserve user's currently selected model if it still exists in the list
      const current = resolveCanonicalModelTitle(list, store.state.currentModel, serverModel);
      store.patch({
        models: list,
        currentModel: current,
      });
    } catch (err) {
      toast(`Не удалось загрузить модели: ${err.message}`, "error");
    }
  },

  async refreshModels() {
    store.patch({ isRefreshingModels: true });
    try {
      await api.refreshModels();
      await actions.loadModels();
      toast("Список моделей обновлён", "ok");
    } catch (err) {
      toast(`Ошибка обновления моделей: ${err.message}`, "error");
    } finally {
      store.patch({ isRefreshingModels: false });
    }
  },

  async refreshLoras() {
    store.patch({ isRefreshingLoras: true });
    try {
      await api.refreshLoras();
      const loras = await api.getLoras();
      store.patch({ loras: Array.isArray(loras) ? loras : [] });
      toast("Список LoRA обновлён", "ok");
    } catch (err) {
      toast(`Ошибка обновления LoRA: ${err.message}`, "error");
    } finally {
      store.patch({ isRefreshingLoras: false });
    }
  },

  applyModelRecommendations(modelObj, { silent = false } = {}) {
    if (!modelObj || !modelObj.recommended) return;
    const rec = modelObj.recommended;
    const patch = {};
    if (rec.width) patch.width = rec.width;
    if (rec.height) patch.height = rec.height;
    if (rec.steps) patch.steps = rec.steps;
    if (rec.cfg_scale != null) patch.cfg_scale = rec.cfg_scale;
    patch.sampler_name = rec.sampler_name || null;
    patch.scheduler = rec.scheduler || null;
    patch.distilled_cfg_scale = rec.distilled_cfg_scale ?? null;
    patch.clip_skip = rec.clip_skip ?? null;

    store.setParams(patch);
    if (!silent) {
      const parts = [
        `${patch.width}×${patch.height}`,
        `Steps ${patch.steps}`,
        `CFG ${patch.cfg_scale}`,
      ];
      if (patch.sampler_name) parts.push(patch.sampler_name);
      toast(`Применены все параметры (${modelObj.family_label}): ${parts.join(", ")}`, "ok");
    }
  },

  applySingleRecommendation(field, modelObj) {
    if (!modelObj || !modelObj.recommended) return;
    const rec = modelObj.recommended;
    switch (field) {
      case "size":
        if (rec.width && rec.height) {
          store.setParams({ width: rec.width, height: rec.height });
          toast(`Размер: ${rec.width}×${rec.height}`, "ok");
        }
        break;
      case "steps":
        if (rec.steps != null) {
          store.setParam("steps", rec.steps);
          toast(`Шаги: ${rec.steps}`, "ok");
        }
        break;
      case "cfg":
        if (rec.cfg_scale != null) {
          store.setParam("cfg_scale", rec.cfg_scale);
          toast(`CFG Scale: ${rec.cfg_scale}`, "ok");
        }
        break;
      case "distilled_cfg":
        if (rec.distilled_cfg_scale != null) {
          store.setParam("distilled_cfg_scale", rec.distilled_cfg_scale);
          toast(`Distilled CFG: ${rec.distilled_cfg_scale}`, "ok");
        }
        break;
      case "sampler":
        if (rec.sampler_name) {
          store.setParams({
            sampler_name: rec.sampler_name,
            scheduler: rec.scheduler || null,
          });
          const label = rec.scheduler ? `${rec.sampler_name} / ${rec.scheduler}` : rec.sampler_name;
          toast(`Сэмплер: ${label}`, "ok");
        }
        break;
      case "clip_skip":
        if (rec.clip_skip != null) {
          store.setParam("clip_skip", rec.clip_skip);
          toast(`CLIP Skip: ${rec.clip_skip}`, "ok");
        }
        break;
      default:
        break;
    }
  },

  async selectModel(checkpointTitle) {
    const prev = store.state.currentModel;
    const canonical = resolveCanonicalModelTitle(store.state.models, checkpointTitle, prev);
    store.patch({ isLoadingModel: true, currentModel: canonical });
    try {
      await api.setOptions({ sd_model_checkpoint: canonical });
      const selectedObj = store.getCurrentModelObj();

      // Automatically prune incompatible active LoRAs so Forge Neo never breaks on wrong-arch LoRAs
      const activeLoras = store.getParam("active_loras", []) || [];
      if (selectedObj && activeLoras.length > 0) {
        const compatible = activeLoras.filter((l) =>
          isLoraCompatibleWithModel(l.family || "unknown", selectedObj, true)
        );
        const removedCount = activeLoras.length - compatible.length;
        if (removedCount > 0) {
          store.setParam("active_loras", compatible);
          toast(`Отключено несовместимых LoRA: ${removedCount}`, "info");
        }
      }

      if (selectedObj && store.getParam("auto_apply_recommended", false)) {
        actions.applyModelRecommendations(selectedObj, { silent: false });
      } else {
        const famLabel = selectedObj ? ` (${selectedObj.family_label})` : "";
        toast(`Модель выбрана${famLabel}`, "ok");
      }
    } catch (err) {
      store.patch({ currentModel: prev });
      toast(`Ошибка смены модели: ${err.message}`, "error");
    } finally {
      store.patch({ isLoadingModel: false });
    }
  },

  async fetchModelCivitai(modelObj) {
    store.patch({ isFetchingCivitai: true });
    try {
      await api.fetchModelCivitai(modelObj);
      await actions.loadModels();
      toast("Рекомендации автора загружены с Civitai", "ok");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      store.patch({ isFetchingCivitai: false });
    }
  },

  async saveModelOverride(payload) {
    await api.saveModelOverride(payload);
    await actions.loadModels();
    toast("Профиль модели сохранён", "ok");
  },

  async saveServerConfig(patch) {
    const res = await api.updateConfig(patch);
    store.patch({
      forgeUrl: res.forge_url,
      saveImagesOnServer: res.save_images_on_server,
      models: [],
      loras: [],
    });
    await actions.checkHealthAndInit();
    toast("Настройки сохранены", "ok");
  },

  async generate() {
    if (store.state.isGenerating || store.state.isLoadingModel) return;
    if (!store.state.connected) {
      toast("Forge Neo не подключен. Запустите start_forge_headless.bat", "error");
      return;
    }

    const tabId = store.state.activeTab;
    const payload = registry.buildPayload(tabId, store.state.params);

    store.patch({
      isGenerating: true,
      progress: 0.02,
      eta: 0,
      progressLabel: "Запуск генерации…",
      livePreview: null,
    });

    startProgressPolling();

    try {
      const result = await api.txt2img(payload);
      const rawImages = Array.isArray(result.images) ? result.images : [];

      let parsedInfo = {};
      if (typeof result.info === "string") {
        try {
          parsedInfo = JSON.parse(result.info);
        } catch {
          parsedInfo = {};
        }
      } else if (result.info && typeof result.info === "object") {
        parsedInfo = result.info;
      }

      const allSeeds = Array.isArray(parsedInfo.all_seeds) ? parsedInfo.all_seeds : [];
      const ts = makeTimestamp();

      const newItems = rawImages.map((b64, idx) => ({
        id: `${ts}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        src: b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`,
        timestamp: ts,
        info: {
          width: parsedInfo.width || payload.width,
          height: parsedInfo.height || payload.height,
          steps: parsedInfo.steps || payload.steps,
          cfg_scale: parsedInfo.cfg_scale ?? payload.cfg_scale,
          seed: allSeeds[idx] ?? parsedInfo.seed ?? null,
          sd_model_name: parsedInfo.sd_model_name || store.state.currentModel,
          prompt: payload.prompt,
          negative_prompt: payload.negative_prompt,
        },
      }));

      if (newItems.length > 0) {
        const nextHistory = [...newItems.reverse(), ...store.state.history].slice(0, 60);
        store.patch({
          history: nextHistory,
          activeImageId: nextHistory[0].id,
        });
      }
    } catch (err) {
      toast(`Ошибка генерации: ${err.message}`, "error");
    } finally {
      stopProgressPolling();
      store.patch({
        isGenerating: false,
        progress: 0,
        eta: 0,
        progressLabel: "",
        livePreview: null,
      });
    }
  },

  async interrupt() {
    try {
      await api.interrupt();
      store.patch({ progressLabel: "Остановка…" });
    } catch (err) {
      toast(`Не удалось остановить: ${err.message}`, "error");
    }
  },
};

function startProgressPolling() {
  stopProgressPolling();
  const poll = async () => {
    if (!store.state.isGenerating) return;
    try {
      const p = await api.getProgress(false);
      if (!store.state.isGenerating) return;

      const st = p.state || {};
      const step = st.sampling_step || 0;
      const steps = st.sampling_steps || store.state.params.steps || 0;
      const jobNo = (st.job_no || 0) + 1;
      const jobCount = st.job_count || store.state.params.n_iter || 1;

      const pct = Math.max(2, Math.min(100, Math.round((p.progress || 0) * 100)));
      let label = `Генерация ${pct}%`;
      if (steps > 0 && step > 0) {
        const batchPart = jobCount > 1 ? ` [${jobNo}/${jobCount}]` : "";
        label = `Шаг ${step}/${steps}${batchPart} • ${pct}%`;
      }

      const preview = p.current_image
        ? p.current_image.startsWith("data:")
          ? p.current_image
          : `data:image/png;base64,${p.current_image}`
        : store.state.livePreview;

      store.patch({
        progress: p.progress || 0,
        eta: p.eta_relative || 0,
        progressLabel: label,
        livePreview: preview,
      });
    } catch {
      // Ignore transient polling failures
    }

    if (store.state.isGenerating) {
      pollTimer = setTimeout(poll, 450);
    }
  };
  pollTimer = setTimeout(poll, 250);
}

function stopProgressPolling() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

const ctx = {
  store,
  api,
  actions,
  toast,
};

function renderTabs() {
  tabNavEl.textContent = "";
  const tabs = registry.getTabs();
  for (const tab of tabs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `tab-btn ${tab.id === store.state.activeTab ? "is-active" : ""}`;
    btn.textContent = tab.label;
    btn.addEventListener("click", () => {
      if (store.state.activeTab === tab.id) return;
      store.patch({ activeTab: tab.id });
      mountWorkspace();
    });
    tabNavEl.appendChild(btn);
  }
}

function mountWorkspace() {
  for (const inst of mountedInstances) {
    if (typeof inst.destroy === "function") inst.destroy();
  }
  mountedInstances = [];
  controlsSlotEl.textContent = "";
  stageSlotEl.textContent = "";

  renderTabs();

  const tabId = store.state.activeTab;
  const controlModules = registry.getModulesFor(tabId, "controls");
  const stageModules = registry.getModulesFor(tabId, "stage");

  for (const mod of controlModules) {
    const inst = mod.mount(controlsSlotEl, ctx);
    if (inst) mountedInstances.push(inst);
  }
  for (const mod of stageModules) {
    const inst = mod.mount(stageSlotEl, ctx);
    if (inst) mountedInstances.push(inst);
  }

  syncUI(store.state);
}

function syncUI(state) {
  // Connection status
  statusWrapEl.classList.remove("is-online", "is-busy", "is-offline");
  if (!state.connected) {
    statusWrapEl.classList.add("is-offline");
    statusTextEl.textContent = "Нет связи с Forge Neo";
  } else if (state.isLoadingModel) {
    statusWrapEl.classList.add("is-busy");
    statusTextEl.textContent = "Загрузка модели…";
  } else if (state.isGenerating) {
    statusWrapEl.classList.add("is-busy");
    statusTextEl.textContent = "Генерация…";
  } else {
    statusWrapEl.classList.add("is-online");
    statusTextEl.textContent = state.mock ? "Демо-режим (Mock)" : "Forge Neo подключён";
  }

  // Generate / Stop buttons & progress
  const canGenerate = state.connected && !state.isGenerating && !state.isLoadingModel;
  btnGenerateEl.disabled = !canGenerate;
  btnGenerateEl.querySelector(".btn-label").textContent = state.isGenerating
    ? "Генерация…"
    : "Генерировать";
  btnInterruptEl.hidden = !state.isGenerating;

  progressWrapEl.hidden = !state.isGenerating;
  if (state.isGenerating) {
    progressLabelEl.textContent = state.progressLabel || "Генерация…";
    progressEtaEl.textContent = formatEta(state.eta);
    progressFillEl.style.width = `${Math.max(4, Math.min(100, Math.round(state.progress * 100)))}%`;
  }

  for (const inst of mountedInstances) {
    if (typeof inst.update === "function") inst.update(state);
  }
}

// Event bindings
btnGenerateEl.addEventListener("click", () => actions.generate());
btnInterruptEl.addEventListener("click", () => actions.interrupt());
btnSettingsEl.addEventListener("click", () => openSettingsModal(ctx));

window.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    actions.generate();
  }
});

// Boot
registerAllModules();
store.subscribe((state) => syncUI(state));
mountWorkspace();

actions.checkHealthAndInit();
setInterval(() => {
  if (!store.state.isGenerating && !store.state.isLoadingModel) {
    actions.checkHealthAndInit();
  }
}, 8000);
