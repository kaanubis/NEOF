/**
 * Module: Smart Model / Checkpoint Selector
 * - Auto-classifies checkpoints into families (SD 1.5, SDXL, Pony, Illustrious, Flux, Z-Image)
 * - Filters models by family pills
 * - Displays optimal & author-recommended parameters, mismatch warnings, trigger/quality chips
 * - One-click apply + optional auto-apply on model switch + Civitai hash lookup + manual override
 */

import { openModelOverrideModal } from "./model_override_modal.js";

const SOURCE_LABELS = {
  civitai_file: "Автор · .civitai.info",
  civitai: "Автор · Civitai",
  local_notes: "Автор · заметка",
  local_json: "Автор · .json",
  manual: "Вручную",
  family_default: "Профиль семейства",
};

const FAMILY_LABELS = {
  sd: "SD 1.5",
  sdxl: "SDXL",
  pony: "Pony",
  illustrious: "Illustrious",
  flux: "Flux",
  zimage: "Z-Image",
  unknown: "Другое",
};

function appendTagToText(current, tag) {
  const clean = (current || "").trim();
  if (!tag) return clean;
  if (clean.toLowerCase().includes(tag.toLowerCase())) return clean;
  if (!clean) return tag;
  return clean.endsWith(",") ? `${clean} ${tag}` : `${clean}, ${tag}`;
}

export const modelSelectorModule = {
  id: "model-selector",
  tab: "txt2img",
  slot: "controls",
  order: 10,

  mount(container, ctx) {
    const section = document.createElement("section");
    section.className = "control-section";
    section.dataset.module = this.id;

    section.innerHTML = `
      <div class="section-header">
        <h2 class="section-title">Модель</h2>
        <span class="field-hint" id="model-status-hint"></span>
      </div>

      <div class="family-filter-row" id="model-family-filters" hidden></div>

      <div class="input-row">
        <select id="select-model" class="select" aria-label="Выбор модели">
          <option value="">Загрузка списка моделей…</option>
        </select>
        <button type="button" id="btn-refresh-models" class="icon-btn" title="Обновить список моделей" aria-label="Обновить список моделей">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="23 4 23 10 17 10"></polyline>
            <polyline points="1 20 1 14 7 14"></polyline>
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
          </svg>
        </button>
      </div>

      <div class="intel-card" id="model-intel-card" hidden>
        <div class="intel-head">
          <div class="intel-badges">
            <span class="family-badge" id="intel-family-badge"></span>
            <span class="variant-badge" id="intel-variant-badge" hidden></span>
            <span class="intel-source" id="intel-source-label"></span>
          </div>
          <div class="intel-head-actions">
            <button type="button" class="text-btn" id="btn-fetch-civitai" title="Загрузить рекомендации автора с Civitai по хешу модели">Civitai</button>
            <button type="button" class="text-btn" id="btn-edit-model" title="Изменить семейство или параметры модели">Изм.</button>
          </div>
        </div>

        <div class="intel-specs mono" id="intel-specs"></div>

        <div class="intel-warning" id="intel-warning" hidden></div>

        <p class="intel-notes" id="intel-notes" hidden></p>

        <div class="intel-tags" id="intel-tags" hidden></div>

        <div class="intel-footer">
          <button type="button" class="btn-secondary btn-compact" id="btn-apply-rec">Применить параметры</button>
          <label class="inline-toggle" title="Автоматически применять оптимальные параметры при переключении модели">
            <input type="checkbox" id="chk-auto-apply" />
            <span>Авто</span>
          </label>
        </div>
      </div>
    `;

    container.appendChild(section);

    const filterRowEl = section.querySelector("#model-family-filters");
    const selectEl = section.querySelector("#select-model");
    const refreshBtn = section.querySelector("#btn-refresh-models");
    const hintEl = section.querySelector("#model-status-hint");

    const intelCard = section.querySelector("#model-intel-card");
    const familyBadge = section.querySelector("#intel-family-badge");
    const variantBadge = section.querySelector("#intel-variant-badge");
    const sourceLabel = section.querySelector("#intel-source-label");
    const fetchCivBtn = section.querySelector("#btn-fetch-civitai");
    const editModelBtn = section.querySelector("#btn-edit-model");
    const specsEl = section.querySelector("#intel-specs");
    const warningEl = section.querySelector("#intel-warning");
    const notesEl = section.querySelector("#intel-notes");
    const tagsEl = section.querySelector("#intel-tags");
    const applyBtn = section.querySelector("#btn-apply-rec");
    const autoApplyChk = section.querySelector("#chk-auto-apply");

    let lastSelectKey = "";
    let lastFilterKey = "";
    let lastIntelKey = "";

    selectEl.addEventListener("change", async () => {
      const targetModel = selectEl.value;
      if (!targetModel) return;
      await ctx.actions.selectModel(targetModel);
    });

    refreshBtn.addEventListener("click", async () => {
      await ctx.actions.refreshModels();
    });

    applyBtn.addEventListener("click", () => {
      const cur = ctx.store.getCurrentModelObj();
      if (cur) ctx.actions.applyModelRecommendations(cur, { silent: false });
    });

    autoApplyChk.addEventListener("change", () => {
      ctx.store.setParam("auto_apply_recommended", autoApplyChk.checked);
    });

    fetchCivBtn.addEventListener("click", async () => {
      const cur = ctx.store.getCurrentModelObj();
      if (cur) await ctx.actions.fetchModelCivitai(cur);
    });

    editModelBtn.addEventListener("click", () => {
      const cur = ctx.store.getCurrentModelObj();
      if (cur) openModelOverrideModal(cur, ctx);
    });

    function renderFamilyFilters(state) {
      const models = state.models || [];
      if (models.length <= 1) {
        filterRowEl.hidden = true;
        return;
      }

      const counts = {};
      for (const m of models) {
        const fam = m.family || "unknown";
        counts[fam] = (counts[fam] || 0) + 1;
      }
      const presentFamilies = Object.keys(counts);
      if (presentFamilies.length <= 1) {
        filterRowEl.hidden = true;
        return;
      }

      const order = [...(state.familyOrder || []), "unknown"];
      const ordered = order.filter((f) => counts[f] > 0);
      const key = `${state.modelFamilyFilter}|${ordered.map((f) => `${f}:${counts[f]}`).join(",")}`;
      if (key === lastFilterKey) {
        filterRowEl.hidden = false;
        return;
      }
      lastFilterKey = key;
      filterRowEl.hidden = false;
      filterRowEl.textContent = "";

      const pills = [
        { id: "all", label: `Все (${models.length})` },
        ...ordered.map((f) => ({ id: f, label: `${FAMILY_LABELS[f] || f}` })),
      ];

      for (const p of pills) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `filter-pill ${state.modelFamilyFilter === p.id ? "is-active" : ""}`;
        btn.dataset.family = p.id;
        btn.textContent = p.label;
        btn.addEventListener("click", () => {
          ctx.store.patch({ modelFamilyFilter: p.id });
        });
        filterRowEl.appendChild(btn);
      }
    }

    function renderIntelCard(state, curModel) {
      if (!curModel || !state.connected) {
        intelCard.hidden = true;
        return;
      }
      intelCard.hidden = false;
      autoApplyChk.checked = Boolean(state.params.auto_apply_recommended);
      fetchCivBtn.disabled = state.isFetchingCivitai || state.isGenerating;
      fetchCivBtn.textContent = state.isFetchingCivitai ? "…" : "Civitai";

      const rec = curModel.recommended || {};
      const author = curModel.author || {};
      const fam = curModel.family || "unknown";

      // Check parameter mismatch dynamically on every state update
      const fmtRange = (r) => (r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`);
      const warnings = [];
      if (Array.isArray(rec.cfg_range) && rec.cfg_range.length === 2) {
        const curCfg = Number(state.params.cfg_scale);
        if (curCfg < rec.cfg_range[0] - 0.5 || curCfg > rec.cfg_range[1] + 0.5) {
          warnings.push(`CFG ${curCfg} вне оптимума (${fmtRange(rec.cfg_range)})`);
        }
      }
      if (Array.isArray(rec.steps_range) && rec.steps_range.length === 2) {
        const curSteps = Number(state.params.steps);
        if (curSteps < rec.steps_range[0] || curSteps > rec.steps_range[1] + 5) {
          warnings.push(`Шаги ${curSteps} вне оптимума (${fmtRange(rec.steps_range)})`);
        }
      }
      if (rec.uses_negative_prompt === false && (state.params.negative_prompt || "").trim().length > 0 && Number(state.params.cfg_scale) <= 1.2) {
        warnings.push("При CFG 1 негативный промт игнорируется");
      }

      if (warnings.length > 0) {
        warningEl.hidden = false;
        warningEl.textContent = warnings.join(" · ");
      } else {
        warningEl.hidden = true;
      }

      const intelKey = JSON.stringify({
        title: curModel.title,
        fam,
        variant: curModel.variant,
        rec,
        author,
        activeSampler: state.params.sampler_name,
        activeSched: state.params.scheduler,
      });
      if (intelKey === lastIntelKey) return;
      lastIntelKey = intelKey;

      familyBadge.textContent = curModel.family_label || FAMILY_LABELS[fam] || fam;
      familyBadge.dataset.family = fam;

      if (curModel.variant) {
        variantBadge.hidden = false;
        variantBadge.textContent = curModel.variant.toUpperCase();
      } else {
        variantBadge.hidden = true;
      }

      sourceLabel.textContent = SOURCE_LABELS[author.source] || "Профиль семейства";

      // Specs pills
      specsEl.textContent = "";
      const specs = [];
      if (rec.width && rec.height) specs.push(`${rec.width}×${rec.height}`);
      if (rec.steps) specs.push(`Steps ${rec.steps}`);
      if (rec.cfg_scale != null) specs.push(`CFG ${rec.cfg_scale}`);
      if (rec.distilled_cfg_scale != null) specs.push(`Distilled ${rec.distilled_cfg_scale}`);
      if (rec.sampler_name) {
        specs.push(rec.scheduler ? `${rec.sampler_name} / ${rec.scheduler}` : rec.sampler_name);
      }
      if (rec.clip_skip && rec.clip_skip > 1) specs.push(`CLIP ${rec.clip_skip}`);

      for (const txt of specs) {
        const sp = document.createElement("span");
        sp.className = "spec-pill";
        sp.textContent = txt;
        specsEl.appendChild(sp);
      }

      const isTagPromptHint =
        Boolean(rec.prompt_hint) &&
        rec.prompt_hint.includes(",") &&
        !/[а-яё]/i.test(rec.prompt_hint);

      // Author notes
      if (author.notes) {
        notesEl.hidden = false;
        notesEl.textContent = author.notes;
      } else if (rec.prompt_hint && !isTagPromptHint) {
        notesEl.hidden = false;
        notesEl.textContent = rec.prompt_hint;
      } else {
        notesEl.hidden = true;
      }

      // Clickable trigger / quality tags
      const triggerTags = [];
      if (Array.isArray(author.trained_words) && author.trained_words.length > 0) {
        triggerTags.push(...author.trained_words);
      } else if (isTagPromptHint) {
        triggerTags.push(rec.prompt_hint);
      }

      tagsEl.textContent = "";
      if (triggerTags.length > 0 || rec.negative_hint) {
        tagsEl.hidden = false;
        for (const tag of triggerTags.slice(0, 5)) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "tag-chip";
          btn.textContent = `+ ${tag}`;
          btn.title = "Добавить в промт";
          btn.addEventListener("click", () => {
            const next = appendTagToText(ctx.store.getParam("prompt", ""), tag);
            ctx.store.setParam("prompt", next);
          });
          tagsEl.appendChild(btn);
        }
        if (rec.negative_hint) {
          const negBtn = document.createElement("button");
          negBtn.type = "button";
          negBtn.className = "tag-chip is-neg";
          negBtn.textContent = "+ Негатив";
          negBtn.title = `Вставить рекомендованный негатив: ${rec.negative_hint}`;
          negBtn.addEventListener("click", () => {
            const next = appendTagToText(ctx.store.getParam("negative_prompt", ""), rec.negative_hint);
            ctx.store.setParam("negative_prompt", next);
          });
          tagsEl.appendChild(negBtn);
        }
      } else {
        tagsEl.hidden = true;
      }
    }

    function update(state) {
      renderFamilyFilters(state);

      const allModels = state.models || [];
      const filter = state.modelFamilyFilter || "all";
      const visibleModels =
        filter === "all"
          ? allModels
          : allModels.filter((m) => (m.family || "unknown") === filter);

      const current = state.currentModel || "";
      const selectKey = `${state.connected}|${filter}|${visibleModels
        .map((m) => `${m.title}:${m.family}`)
        .join("\n")}|${current}`;

      if (selectKey !== lastSelectKey) {
        lastSelectKey = selectKey;
        selectEl.textContent = "";

        if (!state.connected && allModels.length === 0) {
          const opt = document.createElement("option");
          opt.value = "";
          opt.textContent = "Forge Neo недоступен";
          selectEl.appendChild(opt);
        } else if (visibleModels.length === 0) {
          const opt = document.createElement("option");
          opt.value = "";
          opt.textContent = "Нет моделей в выбранном семействе";
          selectEl.appendChild(opt);
        } else {
          // If current model is outside current filter, show an informative placeholder option
          const currentInVisible = visibleModels.some(
            (m) => m.title === current || m.model_name === current
          );
          if (!currentInVisible && current) {
            const ph = document.createElement("option");
            ph.value = "";
            ph.textContent = `— Выберите ${FAMILY_LABELS[filter] || filter} модель —`;
            ph.selected = true;
            selectEl.appendChild(ph);
          }

          for (const m of visibleModels) {
            const opt = document.createElement("option");
            opt.value = m.title;
            const famShort = m.family_short || FAMILY_LABELS[m.family] || "";
            opt.textContent = famShort ? `[${famShort}] ${m.model_name || m.title}` : m.model_name || m.title;
            opt.title = m.title;
            if (m.title === current || m.model_name === current) {
              opt.selected = true;
            }
            selectEl.appendChild(opt);
          }
        }
      }

      const busy = state.isLoadingModel || state.isGenerating || !state.connected;
      selectEl.disabled = busy || visibleModels.length === 0;
      refreshBtn.disabled = state.isRefreshingModels || state.isGenerating || !state.connected;

      const svg = refreshBtn.querySelector("svg");
      if (svg) svg.classList.toggle("spin", state.isRefreshingModels);

      if (state.isLoadingModel) {
        hintEl.textContent = "Загрузка в VRAM…";
      } else if (allModels.length > 0) {
        hintEl.textContent =
          filter === "all"
            ? `${allModels.length} шт.`
            : `${visibleModels.length} из ${allModels.length}`;
      } else {
        hintEl.textContent = "";
      }

      const curModel = ctx.store.getCurrentModelObj();
      renderIntelCard(state, curModel);
    }

    return {
      update,
      destroy() {
        section.remove();
      },
    };
  },

  buildPayload(params, payload) {
    if (params.sampler_name) payload.sampler_name = params.sampler_name;
    if (params.scheduler) payload.scheduler = params.scheduler;
    if (params.distilled_cfg_scale != null) {
      payload.distilled_cfg_scale = Number(params.distilled_cfg_scale);
    }
    if (params.clip_skip && Number(params.clip_skip) > 1) {
      payload.override_settings = {
        ...(payload.override_settings || {}),
        CLIP_stop_at_last_layers: Number(params.clip_skip),
      };
    }
  },
};
