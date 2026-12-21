/**
 * Model Override Modal — Manually override detected model family or author-recommended parameters.
 */

const FAMILY_OPTIONS = [
  { value: "auto", label: "Автоопределение" },
  { value: "sd", label: "SD 1.5" },
  { value: "sdxl", label: "SDXL" },
  { value: "pony", label: "Pony" },
  { value: "illustrious", label: "Illustrious" },
  { value: "flux", label: "Flux" },
  { value: "zimage", label: "Z-Image" },
];

export function openModelOverrideModal(model, ctx) {
  const modalRoot = document.getElementById("modal-root");
  if (!modalRoot || !model) return;

  const rec = model.recommended || {};
  const notes = (model.author && model.author.notes) || "";

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  const optionsHtml = FAMILY_OPTIONS.map(
    (opt) => `<option value="${opt.value}">${opt.label}</option>`
  ).join("");

  backdrop.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="override-modal-title">
      <div class="modal-header">
        <h2 class="modal-title" id="override-modal-title">Профиль модели</h2>
        <button type="button" class="icon-btn" id="btn-close-override" aria-label="Закрыть">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>

      <form id="override-form">
        <div class="modal-body">
          <div class="field-hint mono" id="override-model-name" style="word-break: break-all;"></div>

          <div class="field">
            <label class="field-label" for="ov-family">Семейство модели</label>
            <select id="ov-family" class="select">${optionsHtml}</select>
          </div>

          <div class="override-grid">
            <div class="field">
              <label class="field-label" for="ov-width">Ширина</label>
              <input id="ov-width" class="num-input" type="number" min="64" max="2048" step="8" />
            </div>
            <div class="field">
              <label class="field-label" for="ov-height">Высота</label>
              <input id="ov-height" class="num-input" type="number" min="64" max="2048" step="8" />
            </div>
            <div class="field">
              <label class="field-label" for="ov-steps">Шаги</label>
              <input id="ov-steps" class="num-input" type="number" min="1" max="150" step="1" />
            </div>
            <div class="field">
              <label class="field-label" for="ov-cfg">CFG Scale</label>
              <input id="ov-cfg" class="num-input" type="number" min="1" max="30" step="0.5" />
            </div>
            <div class="field">
              <label class="field-label" for="ov-sampler">Sampler</label>
              <input id="ov-sampler" class="input" type="text" placeholder="Euler a" />
            </div>
            <div class="field">
              <label class="field-label" for="ov-scheduler">Scheduler</label>
              <input id="ov-scheduler" class="input" type="text" placeholder="Karras" />
            </div>
          </div>

          <div class="field">
            <label class="field-label" for="ov-notes">Заметка / рекомендации автора</label>
            <textarea id="ov-notes" class="textarea textarea-neg" rows="2" placeholder="Триггеры, особенности модели…"></textarea>
          </div>
        </div>

        <div class="modal-footer">
          <button type="button" class="text-btn" id="btn-reset-override" style="margin-right: auto;">Сбросить</button>
          <button type="button" class="btn-secondary" id="btn-cancel-override">Отмена</button>
          <button type="submit" class="btn-primary" style="flex: 0 0 auto; padding: 8px 16px;">Сохранить</button>
        </div>
      </form>
    </div>
  `;

  modalRoot.textContent = "";
  modalRoot.appendChild(backdrop);

  backdrop.querySelector("#override-model-name").textContent = model.model_name || model.title;

  const familyEl = backdrop.querySelector("#ov-family");
  const widthEl = backdrop.querySelector("#ov-width");
  const heightEl = backdrop.querySelector("#ov-height");
  const stepsEl = backdrop.querySelector("#ov-steps");
  const cfgEl = backdrop.querySelector("#ov-cfg");
  const samplerEl = backdrop.querySelector("#ov-sampler");
  const schedulerEl = backdrop.querySelector("#ov-scheduler");
  const notesEl = backdrop.querySelector("#ov-notes");

  familyEl.value = model.detection_source === "manual" ? model.family : "auto";
  widthEl.value = rec.width != null ? String(rec.width) : "";
  heightEl.value = rec.height != null ? String(rec.height) : "";
  stepsEl.value = rec.steps != null ? String(rec.steps) : "";
  cfgEl.value = rec.cfg_scale != null ? String(rec.cfg_scale) : "";
  samplerEl.value = rec.sampler_name || "";
  schedulerEl.value = rec.scheduler || "";
  notesEl.value = notes;

  const close = () => {
    modalRoot.textContent = "";
    window.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
  };

  backdrop.querySelector("#btn-close-override").addEventListener("click", close);
  backdrop.querySelector("#btn-cancel-override").addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener("keydown", onKey);

  backdrop.querySelector("#btn-reset-override").addEventListener("click", async () => {
    try {
      await ctx.actions.saveModelOverride({
        key: model.title,
        family: "auto",
        recommended: {},
        notes: "",
      });
      close();
    } catch (err) {
      ctx.toast(err.message, "error");
    }
  });

  backdrop.querySelector("#override-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const recommended = {};
    if (widthEl.value) recommended.width = parseInt(widthEl.value, 10);
    if (heightEl.value) recommended.height = parseInt(heightEl.value, 10);
    if (stepsEl.value) recommended.steps = parseInt(stepsEl.value, 10);
    if (cfgEl.value) recommended.cfg_scale = parseFloat(cfgEl.value);
    if (samplerEl.value.trim()) recommended.sampler_name = samplerEl.value.trim();
    if (schedulerEl.value.trim()) recommended.scheduler = schedulerEl.value.trim();

    try {
      await ctx.actions.saveModelOverride({
        key: model.title,
        family: familyEl.value,
        recommended,
        notes: notesEl.value,
      });
      close();
    } catch (err) {
      ctx.toast(err.message, "error");
    }
  });
}
