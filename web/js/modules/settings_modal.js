/**
 * Settings Modal — Configure Forge Neo API endpoint and server save behavior.
 */

export function openSettingsModal(ctx) {
  const modalRoot = document.getElementById("modal-root");
  if (!modalRoot) return;

  const state = ctx.store.state;

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  backdrop.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
      <div class="modal-header">
        <h2 class="modal-title" id="settings-modal-title">Настройки подключения</h2>
        <button type="button" class="icon-btn" id="btn-close-settings" aria-label="Закрыть">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>

      <form id="settings-form">
        <div class="modal-body">
          <div class="field">
            <label class="field-label" for="input-forge-url">URL Forge Neo API (headless)</label>
            <input
              id="input-forge-url"
              class="input mono"
              type="url"
              required
              placeholder="http://127.0.0.1:7861"
            />
            <span class="field-hint">Проксируется через server.py. По умолчанию 127.0.0.1:7861 (без Gradio).</span>
          </div>

          <label class="checkbox-row">
            <input type="checkbox" id="chk-save-server" />
            <span>Сохранять PNG также в папку outputs Forge Neo</span>
          </label>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn-secondary" id="btn-cancel-settings">Отмена</button>
          <button type="submit" class="btn-primary" style="flex: 0 0 auto; padding: 8px 16px;">Сохранить</button>
        </div>
      </form>
    </div>
  `;

  modalRoot.textContent = "";
  modalRoot.appendChild(backdrop);

  const urlInput = backdrop.querySelector("#input-forge-url");
  const saveChk = backdrop.querySelector("#chk-save-server");
  const closeBtn = backdrop.querySelector("#btn-close-settings");
  const cancelBtn = backdrop.querySelector("#btn-cancel-settings");
  const form = backdrop.querySelector("#settings-form");

  urlInput.value = state.forgeUrl || "http://127.0.0.1:7861";
  saveChk.checked = Boolean(state.saveImagesOnServer);

  const close = () => {
    modalRoot.textContent = "";
    window.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
  };

  closeBtn.addEventListener("click", close);
  cancelBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener("keydown", onKey);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await ctx.actions.saveServerConfig({
        forge_url: urlInput.value.trim(),
        save_images_on_server: saveChk.checked,
      });
      close();
    } catch (err) {
      ctx.toast(err.message, "error");
    }
  });
}
