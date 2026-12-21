/**
 * Module: Core Sampling Parameters (Steps, CFG Scale, Generation Count)
 */

function bindSliderPair(rangeEl, numEl, { min, max, step, isFloat, onChange }) {
  function commit(raw) {
    let val = isFloat ? parseFloat(raw) : parseInt(raw, 10);
    if (!Number.isFinite(val)) return;
    val = Math.max(min, Math.min(max, val));
    if (isFloat) {
      val = Math.round(val / step) * step;
      val = Number(val.toFixed(2));
    }
    rangeEl.value = String(val);
    numEl.value = String(val);
    onChange(val);
  }

  rangeEl.addEventListener("input", () => commit(rangeEl.value));
  numEl.addEventListener("change", () => commit(numEl.value));
}

export const samplingModule = {
  id: "sampling",
  tab: "txt2img",
  slot: "controls",
  order: 40,

  mount(container, ctx) {
    const section = document.createElement("section");
    section.className = "control-section";
    section.dataset.module = this.id;

    section.innerHTML = `
      <div class="section-header">
        <h2 class="section-title">Параметры</h2>
      </div>

      <div class="slider-field">
        <div class="slider-top">
          <label class="field-label" for="input-steps">Шаги</label>
          <input id="input-steps" class="num-input num-input-compact" type="number" min="1" max="150" step="1" />
        </div>
        <input id="range-steps" class="range-input" type="range" min="1" max="100" step="1" aria-label="Шаги" />
      </div>

      <div class="slider-field">
        <div class="slider-top">
          <label class="field-label" for="input-cfg">CFG Scale</label>
          <input id="input-cfg" class="num-input num-input-compact" type="number" min="1" max="30" step="0.5" />
        </div>
        <input id="range-cfg" class="range-input" type="range" min="1" max="20" step="0.5" aria-label="CFG Scale" />
      </div>

      <div class="slider-field">
        <div class="slider-top">
          <label class="field-label" for="input-count">Количество генераций</label>
          <input id="input-count" class="num-input num-input-compact" type="number" min="1" max="50" step="1" />
        </div>
        <input id="range-count" class="range-input" type="range" min="1" max="16" step="1" aria-label="Количество генераций" />
      </div>
    `;

    container.appendChild(section);

    const stepsNum = section.querySelector("#input-steps");
    const stepsRange = section.querySelector("#range-steps");
    const cfgNum = section.querySelector("#input-cfg");
    const cfgRange = section.querySelector("#range-cfg");
    const countNum = section.querySelector("#input-count");
    const countRange = section.querySelector("#range-count");

    bindSliderPair(stepsRange, stepsNum, {
      min: 1,
      max: 150,
      step: 1,
      isFloat: false,
      onChange: (v) => ctx.store.setParam("steps", v),
    });

    bindSliderPair(cfgRange, cfgNum, {
      min: 1,
      max: 30,
      step: 0.5,
      isFloat: true,
      onChange: (v) => ctx.store.setParam("cfg_scale", v),
    });

    bindSliderPair(countRange, countNum, {
      min: 1,
      max: 50,
      step: 1,
      isFloat: false,
      onChange: (v) => ctx.store.setParam("n_iter", v),
    });

    function update(state) {
      const { steps, cfg_scale, n_iter } = state.params;

      if (document.activeElement !== stepsNum) stepsNum.value = String(steps);
      stepsRange.value = String(Math.min(100, steps));

      if (document.activeElement !== cfgNum) cfgNum.value = String(cfg_scale);
      cfgRange.value = String(Math.min(20, cfg_scale));

      if (document.activeElement !== countNum) countNum.value = String(n_iter);
      countRange.value = String(Math.min(16, n_iter));
    }

    return {
      update,
      destroy() {
        section.remove();
      },
    };
  },

  buildPayload(params, payload) {
    payload.steps = Math.max(1, parseInt(params.steps, 10) || 25);
    payload.cfg_scale = Math.max(1, parseFloat(params.cfg_scale) || 7.0);
    payload.n_iter = Math.max(1, parseInt(params.n_iter, 10) || 1);
  },
};
