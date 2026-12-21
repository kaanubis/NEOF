/**
 * Module: Image Dimensions (Width × Height, Swap, Family-Aware Quick Presets)
 */

const DEFAULT_PRESETS = [
  { label: "512×512", w: 512, h: 512 },
  { label: "768×1024", w: 768, h: 1024 },
  { label: "832×1216", w: 832, h: 1216 },
  { label: "1024×1024", w: 1024, h: 1024 },
  { label: "1216×832", w: 1216, h: 832 },
  { label: "1344×768", w: 1344, h: 768 },
];

function clampDim(val, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(64, Math.min(2048, Math.round(n / 8) * 8));
}

export const dimensionsModule = {
  id: "dimensions",
  tab: "txt2img",
  slot: "controls",
  order: 35,

  mount(container, ctx) {
    const section = document.createElement("section");
    section.className = "control-section";
    section.dataset.module = this.id;

    section.innerHTML = `
      <div class="section-header">
        <h2 class="section-title">Размер изображения</h2>
        <span class="field-hint mono" id="dim-mp-hint"></span>
      </div>

      <div class="dim-grid">
        <div class="field">
          <label class="field-label" for="input-width">Ширина</label>
          <input id="input-width" class="num-input" type="number" min="64" max="2048" step="8" />
        </div>

        <button type="button" id="btn-swap-dim" class="icon-btn" title="Поменять ширину и высоту" aria-label="Поменять ширину и высоту">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="17 1 21 5 17 9"></polyline>
            <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
            <polyline points="7 23 3 19 7 15"></polyline>
            <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
          </svg>
        </button>

        <div class="field">
          <label class="field-label" for="input-height">Высота</label>
          <input id="input-height" class="num-input" type="number" min="64" max="2048" step="8" />
        </div>
      </div>

      <div class="preset-row" id="dim-presets"></div>
    `;

    container.appendChild(section);

    const widthEl = section.querySelector("#input-width");
    const heightEl = section.querySelector("#input-height");
    const swapBtn = section.querySelector("#btn-swap-dim");
    const presetsEl = section.querySelector("#dim-presets");
    const mpHint = section.querySelector("#dim-mp-hint");

    let lastPresetsKey = "";
    let chipButtons = [];

    function renderPresets(presets) {
      const key = presets.map((p) => p.label).join("|");
      if (key === lastPresetsKey) return;
      lastPresetsKey = key;
      presetsEl.textContent = "";
      chipButtons = presets.map((p) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "preset-chip";
        btn.textContent = p.label;
        btn.dataset.w = String(p.w);
        btn.dataset.h = String(p.h);
        btn.addEventListener("click", () => {
          ctx.store.setParams({ width: p.w, height: p.h });
        });
        presetsEl.appendChild(btn);
        return btn;
      });
    }

    widthEl.addEventListener("change", () => {
      const next = clampDim(widthEl.value, ctx.store.getParam("width", 1024));
      widthEl.value = String(next);
      ctx.store.setParam("width", next);
    });

    heightEl.addEventListener("change", () => {
      const next = clampDim(heightEl.value, ctx.store.getParam("height", 1024));
      heightEl.value = String(next);
      ctx.store.setParam("height", next);
    });

    swapBtn.addEventListener("click", () => {
      const w = ctx.store.getParam("width", 1024);
      const h = ctx.store.getParam("height", 1024);
      ctx.store.setParams({ width: h, height: w });
    });

    function update(state) {
      const w = state.params.width;
      const h = state.params.height;

      const curModel = ctx.store.getCurrentModelObj();
      const presets =
        curModel && Array.isArray(curModel.presets) && curModel.presets.length > 0
          ? curModel.presets
          : DEFAULT_PRESETS;
      renderPresets(presets);

      if (document.activeElement !== widthEl) widthEl.value = String(w);
      if (document.activeElement !== heightEl) heightEl.value = String(h);

      const mp = ((w * h) / 1_000_000).toFixed(2);
      mpHint.textContent = `${mp} MP`;

      for (const btn of chipButtons) {
        const active = Number(btn.dataset.w) === w && Number(btn.dataset.h) === h;
        btn.classList.toggle("is-active", active);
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
    payload.width = clampDim(params.width, 1024);
    payload.height = clampDim(params.height, 1024);
  },
};
