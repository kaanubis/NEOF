/**
 * Module: Family-Filtered LoRA Selector
 * - Automatically filters available LoRAs to match the currently selected model's family
 *   (sd, sdxl, pony, illustrious, flux, zimage).
 * - Optional "+ совместимые" toggle for SDXL-lineage families (e.g. Pony/Illustrious + SDXL).
 * - Inline weight slider, clickable trigger words, and automatic <lora:alias:weight> injection.
 */

const FAMILY_LABELS = {
  sd: "SD 1.5",
  sdxl: "SDXL",
  pony: "Pony",
  illustrious: "Illustrious",
  flux: "Flux",
  zimage: "Z-Image",
  unknown: "Другое",
};

function appendTrigger(current, tag) {
  const clean = (current || "").trim();
  if (!tag) return clean;
  if (clean.toLowerCase().includes(tag.toLowerCase())) return clean;
  if (!clean) return tag;
  return clean.endsWith(",") ? `${clean} ${tag}` : `${clean}, ${tag}`;
}

export function isLoraCompatibleWithModel(loraFamily, modelObj, includeSecondary = false) {
  if (!modelObj) return true;
  const primary = modelObj.compatible_loras || [modelObj.family || "unknown"];
  if (primary.includes(loraFamily)) return true;
  if (includeSecondary) {
    const secondary = modelObj.secondary_loras || [];
    if (secondary.includes(loraFamily)) return true;
  }
  return false;
}

export const loraPanelModule = {
  id: "lora-panel",
  tab: "txt2img",
  slot: "controls",
  order: 45,

  mount(container, ctx) {
    const section = document.createElement("section");
    section.className = "control-section";
    section.dataset.module = this.id;

    section.innerHTML = `
      <div class="section-header">
        <div class="section-title-group">
          <h2 class="section-title">LoRA</h2>
          <span class="family-badge family-badge-sm" id="lora-family-tag" hidden></span>
          <span class="field-hint mono" id="lora-count-hint"></span>
        </div>
        <button type="button" id="btn-refresh-loras" class="icon-btn icon-btn-sm" title="Обновить список LoRA" aria-label="Обновить список LoRA">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="23 4 23 10 17 10"></polyline>
            <polyline points="1 20 1 14 7 14"></polyline>
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
          </svg>
        </button>
      </div>

      <div class="lora-active-list" id="lora-active-list" hidden></div>

      <div class="lora-toolbar">
        <input id="input-lora-search" class="input input-sm" type="search" placeholder="Поиск LoRA…" autocomplete="off" />
        <button type="button" class="filter-pill" id="btn-lora-secondary" hidden title="Показать также совместимые LoRA смежного семейства"></button>
        <button type="button" class="filter-pill" id="btn-lora-all" title="Показать все LoRA без фильтра по семейству">Все</button>
      </div>

      <div class="lora-list" id="lora-list"></div>
    `;

    container.appendChild(section);

    const familyTagEl = section.querySelector("#lora-family-tag");
    const countHintEl = section.querySelector("#lora-count-hint");
    const refreshBtn = section.querySelector("#btn-refresh-loras");
    const activeListEl = section.querySelector("#lora-active-list");
    const searchEl = section.querySelector("#input-lora-search");
    const secondaryBtn = section.querySelector("#btn-lora-secondary");
    const allBtn = section.querySelector("#btn-lora-all");
    const listEl = section.querySelector("#lora-list");

    let searchQuery = "";
    let showSecondary = false;
    let showAll = false;
    let lastRenderKey = "";

    function toggleLora(loraObj) {
      const current = [...(ctx.store.getParam("active_loras", []) || [])];
      const idx = current.findIndex((item) => item.name === loraObj.name);
      if (idx >= 0) {
        current.splice(idx, 1);
      } else {
        current.push({
          name: loraObj.name,
          alias: loraObj.alias || loraObj.name,
          family: loraObj.family || "unknown",
          weight: loraObj.preferred_weight != null ? Number(loraObj.preferred_weight) : 0.8,
          trained_words: loraObj.trained_words || [],
        });
      }
      ctx.store.setParam("active_loras", current);
    }

    function updateLoraWeight(name, weight) {
      const current = [...(ctx.store.getParam("active_loras", []) || [])];
      const item = current.find((l) => l.name === name);
      if (!item) return;
      item.weight = weight;
      ctx.store.setParam("active_loras", current);
    }

    function removeLora(name) {
      const current = (ctx.store.getParam("active_loras", []) || []).filter((l) => l.name !== name);
      ctx.store.setParam("active_loras", current);
    }

    searchEl.addEventListener("input", () => {
      searchQuery = searchEl.value.trim().toLowerCase();
      lastRenderKey = "";
      update(ctx.store.state);
    });

    secondaryBtn.addEventListener("click", () => {
      showSecondary = !showSecondary;
      if (showSecondary) showAll = false;
      lastRenderKey = "";
      update(ctx.store.state);
    });

    allBtn.addEventListener("click", () => {
      showAll = !showAll;
      if (showAll) showSecondary = false;
      lastRenderKey = "";
      update(ctx.store.state);
    });

    refreshBtn.addEventListener("click", async () => {
      await ctx.actions.refreshLoras();
    });

    function update(state) {
      const curModel = ctx.store.getCurrentModelObj();
      const modelFamily = (curModel && curModel.family) || "unknown";
      const secondaryFamilies = (curModel && curModel.secondary_loras) || [];
      const allLoras = state.loras || [];
      const activeLoras = state.params.active_loras || [];

      refreshBtn.disabled = state.isRefreshingLoras || state.isGenerating || !state.connected;
      const svg = refreshBtn.querySelector("svg");
      if (svg) svg.classList.toggle("spin", state.isRefreshingLoras);

      if (curModel && modelFamily !== "unknown") {
        familyTagEl.hidden = false;
        familyTagEl.textContent = curModel.family_short || FAMILY_LABELS[modelFamily] || modelFamily;
        familyTagEl.dataset.family = modelFamily;
      } else {
        familyTagEl.hidden = true;
      }

      if (secondaryFamilies.length > 0 && modelFamily !== "unknown") {
        secondaryBtn.hidden = false;
        const secLabel = secondaryFamilies.map((f) => FAMILY_LABELS[f] || f).join("/");
        secondaryBtn.textContent = `+ ${secLabel}`;
        secondaryBtn.classList.toggle("is-active", showSecondary);
      } else {
        secondaryBtn.hidden = true;
        showSecondary = false;
      }

      allBtn.classList.toggle("is-active", showAll);

      const filtered = allLoras.filter((lora) => {
        if (!showAll && curModel && modelFamily !== "unknown") {
          if (!isLoraCompatibleWithModel(lora.family || "unknown", curModel, showSecondary)) {
            return false;
          }
        }
        if (searchQuery) {
          const hay = `${lora.name} ${lora.alias} ${(lora.trained_words || []).join(" ")}`.toLowerCase();
          if (!hay.includes(searchQuery)) return false;
        }
        return true;
      });

      countHintEl.textContent = allLoras.length > 0 ? `${filtered.length} / ${allLoras.length}` : "0";

      const renderKey = JSON.stringify({
        connected: state.connected,
        modelFamily,
        showSecondary,
        showAll,
        searchQuery,
        active: activeLoras.map((l) => `${l.name}:${l.weight}`),
        filtered: filtered.map((l) => `${l.name}:${l.family}`),
      });
      if (renderKey === lastRenderKey) return;
      lastRenderKey = renderKey;

      // Render active LoRAs
      activeListEl.textContent = "";
      if (activeLoras.length > 0) {
        activeListEl.hidden = false;
        for (const item of activeLoras) {
          const compatible = isLoraCompatibleWithModel(item.family || "unknown", curModel, true);
          const card = document.createElement("div");
          card.className = `lora-active-item ${compatible ? "" : "is-incompatible"}`;

          const top = document.createElement("div");
          top.className = "lora-active-top";

          const titleWrap = document.createElement("div");
          titleWrap.className = "lora-active-name";
          titleWrap.textContent = item.alias || item.name;
          titleWrap.title = item.name;

          const rightWrap = document.createElement("div");
          rightWrap.className = "lora-active-controls";

          const weightVal = document.createElement("span");
          weightVal.className = "mono lora-weight-val";
          weightVal.textContent = Number(item.weight).toFixed(2);

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "text-btn";
          delBtn.textContent = "×";
          delBtn.title = "Убрать LoRA";
          delBtn.addEventListener("click", () => removeLora(item.name));

          rightWrap.appendChild(weightVal);
          rightWrap.appendChild(delBtn);
          top.appendChild(titleWrap);
          top.appendChild(rightWrap);
          card.appendChild(top);

          const slider = document.createElement("input");
          slider.type = "range";
          slider.className = "range-input";
          slider.min = "-1.5";
          slider.max = "2";
          slider.step = "0.05";
          slider.value = String(item.weight);
          slider.addEventListener("input", () => {
            const w = Number(parseFloat(slider.value).toFixed(2));
            weightVal.textContent = w.toFixed(2);
            updateLoraWeight(item.name, w);
          });
          card.appendChild(slider);

          if (Array.isArray(item.trained_words) && item.trained_words.length > 0) {
            const trRow = document.createElement("div");
            trRow.className = "intel-tags";
            for (const tw of item.trained_words.slice(0, 4)) {
              const tBtn = document.createElement("button");
              tBtn.type = "button";
              tBtn.className = "tag-chip";
              tBtn.textContent = `+ ${tw}`;
              tBtn.title = "Добавить триггер LoRA в промт";
              tBtn.addEventListener("click", () => {
                ctx.store.setParam("prompt", appendTrigger(ctx.store.getParam("prompt", ""), tw));
              });
              trRow.appendChild(tBtn);
            }
            card.appendChild(trRow);
          }

          activeListEl.appendChild(card);
        }
      } else {
        activeListEl.hidden = true;
      }

      // Render filtered available LoRAs
      listEl.textContent = "";
      if (!state.connected) {
        const empty = document.createElement("div");
        empty.className = "lora-empty";
        empty.textContent = "Подключитесь к Forge Neo для загрузки LoRA";
        listEl.appendChild(empty);
        return;
      }

      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "lora-empty";
        empty.textContent =
          allLoras.length === 0
            ? "В папке models/Lora пока нет файлов"
            : `Нет LoRA для семейства ${FAMILY_LABELS[modelFamily] || modelFamily}`;
        listEl.appendChild(empty);
        return;
      }

      const activeNames = new Set(activeLoras.map((l) => l.name));
      for (const lora of filtered) {
        const isActive = activeNames.has(lora.name);
        const row = document.createElement("button");
        row.type = "button";
        row.className = `lora-row ${isActive ? "is-selected" : ""}`;
        row.dataset.lora = lora.name;
        row.dataset.family = lora.family || "unknown";

        const nameSpan = document.createElement("span");
        nameSpan.className = "lora-row-name";
        nameSpan.textContent = lora.alias || lora.name;
        nameSpan.title = lora.path || lora.name;

        const metaSpan = document.createElement("span");
        metaSpan.className = "lora-row-meta";

        if (showAll || showSecondary) {
          const badge = document.createElement("span");
          badge.className = "family-badge family-badge-xs";
          badge.dataset.family = lora.family || "unknown";
          badge.textContent = lora.family_short || FAMILY_LABELS[lora.family] || "?";
          metaSpan.appendChild(badge);
        }

        const mark = document.createElement("span");
        mark.className = "lora-row-mark mono";
        mark.textContent = isActive ? "✓" : "+";
        metaSpan.appendChild(mark);

        row.appendChild(nameSpan);
        row.appendChild(metaSpan);
        row.addEventListener("click", () => toggleLora(lora));
        listEl.appendChild(row);
      }
    }

    return {
      update,
      destroy() {
        section.remove();
      },
    };
  },

  buildPayload(params, payload) {
    const active = params.active_loras || [];
    if (active.length === 0) return;

    const existingPrompt = payload.prompt || "";
    const tagsToAdd = [];
    for (const item of active) {
      const alias = item.alias || item.name;
      if (!alias) continue;
      // Avoid duplicating if user already typed <lora:alias:...> manually
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`<lora:${escaped}:`, "i");
      if (!re.test(existingPrompt)) {
        const w = Number(item.weight ?? 0.8).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
        tagsToAdd.push(`<lora:${alias}:${w}>`);
      }
    }
    if (tagsToAdd.length > 0) {
      const base = existingPrompt.trim();
      payload.prompt = base ? `${base} ${tagsToAdd.join(" ")}` : tagsToAdd.join(" ");
    }
  },
};
