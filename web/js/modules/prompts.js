/**
 * Module: Prompts (Positive & Negative)
 */

export const promptsModule = {
  id: "prompts",
  tab: "txt2img",
  slot: "controls",
  order: 20,

  mount(container, ctx) {
    const section = document.createElement("section");
    section.className = "control-section";
    section.dataset.module = this.id;

    section.innerHTML = `
      <div class="field">
        <div class="field-label-row">
          <label class="field-label" for="input-prompt">Промт</label>
          <button type="button" class="text-btn" id="btn-clear-prompt" title="Очистить промт">Очистить</button>
        </div>
        <textarea
          id="input-prompt"
          class="textarea"
          rows="4"
          placeholder="Опишите сцену, стиль, освещение…"
          spellcheck="false"
        ></textarea>
      </div>

      <div class="field">
        <div class="field-label-row">
          <label class="field-label" for="input-negative">Негативный промт</label>
          <button type="button" class="text-btn" id="btn-clear-negative" title="Очистить негативный промт">Очистить</button>
        </div>
        <textarea
          id="input-negative"
          class="textarea textarea-neg"
          rows="3"
          placeholder="Чего избегать на изображении…"
          spellcheck="false"
        ></textarea>
      </div>
    `;

    container.appendChild(section);

    const promptEl = section.querySelector("#input-prompt");
    const negEl = section.querySelector("#input-negative");
    const clearPromptBtn = section.querySelector("#btn-clear-prompt");
    const clearNegBtn = section.querySelector("#btn-clear-negative");

    promptEl.value = ctx.store.getParam("prompt", "");
    negEl.value = ctx.store.getParam("negative_prompt", "");

    promptEl.addEventListener("input", () => {
      ctx.store.setParam("prompt", promptEl.value);
    });

    negEl.addEventListener("input", () => {
      ctx.store.setParam("negative_prompt", negEl.value);
    });

    clearPromptBtn.addEventListener("click", () => {
      promptEl.value = "";
      ctx.store.setParam("prompt", "");
      promptEl.focus();
    });

    clearNegBtn.addEventListener("click", () => {
      negEl.value = "";
      ctx.store.setParam("negative_prompt", "");
      negEl.focus();
    });

    return {
      update(state) {
        if (document.activeElement !== promptEl && promptEl.value !== state.params.prompt) {
          promptEl.value = state.params.prompt || "";
        }
        if (document.activeElement !== negEl && negEl.value !== state.params.negative_prompt) {
          negEl.value = state.params.negative_prompt || "";
        }
      },
      destroy() {
        section.remove();
      },
    };
  },

  buildPayload(params, payload) {
    payload.prompt = params.prompt || "";
    payload.negative_prompt = params.negative_prompt || "";
  },
};
