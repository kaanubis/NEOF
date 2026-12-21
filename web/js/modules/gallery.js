/**
 * Module: Output Stage & Session Gallery
 * Displays live generation preview, active result image, metadata bar, PNG download, lightbox, and session filmstrip.
 */

export const galleryModule = {
  id: "gallery",
  tab: "all",
  slot: "stage",
  order: 10,

  mount(container, ctx) {
    const root = document.createElement("div");
    root.style.display = "contents";

    root.innerHTML = `
      <div class="stage-viewport" id="stage-viewport">
        <div class="stage-empty" id="stage-empty">
          <div class="stage-empty-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
              <circle cx="8.5" cy="8.5" r="1.5"></circle>
              <polyline points="21 15 16 10 5 21"></polyline>
            </svg>
          </div>
          <p>Введите промт и нажмите <strong>Генерировать</strong>, чтобы создать изображение через Forge Neo API.</p>
        </div>

        <div class="stage-frame" id="stage-frame" hidden>
          <img id="stage-image" class="stage-image" alt="Сгенерированное изображение" />
          <span class="stage-preview-badge" id="stage-preview-badge" hidden>Превью</span>
        </div>
      </div>

      <div class="stage-toolbar" id="stage-toolbar" hidden>
        <div class="stage-meta" id="stage-meta"></div>
        <div class="stage-actions">
          <button type="button" class="btn-secondary" id="btn-download-img">Скачать PNG</button>
          <button type="button" class="text-btn" id="btn-clear-history" title="Очистить историю сессии">Очистить</button>
        </div>
      </div>

      <div class="filmstrip" id="filmstrip" hidden></div>
    `;

    container.appendChild(root);

    const emptyEl = container.querySelector("#stage-empty");
    const frameEl = container.querySelector("#stage-frame");
    const imgEl = container.querySelector("#stage-image");
    const previewBadge = container.querySelector("#stage-preview-badge");
    const toolbarEl = container.querySelector("#stage-toolbar");
    const metaEl = container.querySelector("#stage-meta");
    const downloadBtn = container.querySelector("#btn-download-img");
    const clearBtn = container.querySelector("#btn-clear-history");
    const filmstripEl = container.querySelector("#filmstrip");

    let lastFilmstripKey = "";

    imgEl.addEventListener("click", () => {
      if (!imgEl.src) return;
      const backdrop = document.createElement("div");
      backdrop.className = "lightbox-backdrop";
      const fullImg = document.createElement("img");
      fullImg.src = imgEl.src;
      fullImg.alt = "Полноразмерный просмотр";
      backdrop.appendChild(fullImg);

      const close = () => {
        backdrop.remove();
        window.removeEventListener("keydown", onKey);
      };
      const onKey = (e) => {
        if (e.key === "Escape") close();
      };
      backdrop.addEventListener("click", close);
      window.addEventListener("keydown", onKey);
      document.body.appendChild(backdrop);
    });

    downloadBtn.addEventListener("click", () => {
      const state = ctx.store.state;
      const active = state.history.find((item) => item.id === state.activeImageId);
      if (!active) return;

      const a = document.createElement("a");
      a.href = active.src;
      const seedPart = active.info?.seed != null ? `_seed${active.info.seed}` : "";
      a.download = `fneo_${active.timestamp}${seedPart}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    });

    clearBtn.addEventListener("click", () => {
      ctx.store.patch({ history: [], activeImageId: null });
    });

    function update(state) {
      const showLivePreview = state.isGenerating && Boolean(state.livePreview);
      const activeItem = state.history.find((item) => item.id === state.activeImageId) || state.history[0] || null;

      if (showLivePreview) {
        emptyEl.hidden = true;
        frameEl.hidden = false;
        previewBadge.hidden = false;
        previewBadge.textContent = state.progressLabel || "Превью";
        imgEl.src = state.livePreview;
      } else if (activeItem) {
        emptyEl.hidden = true;
        frameEl.hidden = false;
        previewBadge.hidden = true;
        if (imgEl.src !== activeItem.src) {
          imgEl.src = activeItem.src;
        }
      } else {
        emptyEl.hidden = false;
        frameEl.hidden = true;
        previewBadge.hidden = true;
      }

      if (activeItem) {
        toolbarEl.hidden = false;
        metaEl.textContent = "";
        const info = activeItem.info || {};
        const items = [];
        if (info.width && info.height) items.push(`${info.width}×${info.height}`);
        if (info.steps) items.push(`Steps: ${info.steps}`);
        if (info.cfg_scale != null) items.push(`CFG: ${info.cfg_scale}`);
        if (info.seed != null) items.push(`Seed: ${info.seed}`);
        if (info.sd_model_name) items.push(info.sd_model_name.replace(/\s*\[[^\]]+\]\s*$/, ""));

        for (const text of items) {
          const span = document.createElement("span");
          span.className = "mono";
          span.textContent = text;
          metaEl.appendChild(span);
        }
      } else {
        toolbarEl.hidden = true;
      }

      // Filmstrip
      if (state.history.length > 0) {
        filmstripEl.hidden = false;
        const fKey = `${state.activeImageId}|${state.history.map((h) => h.id).join(",")}`;
        if (fKey !== lastFilmstripKey) {
          lastFilmstripKey = fKey;
          filmstripEl.textContent = "";
          for (const item of state.history) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "thumb-btn";
            if (item.id === (activeItem && activeItem.id)) {
              btn.classList.add("is-active");
            }
            btn.title = item.info?.seed != null ? `Seed: ${item.info.seed}` : "Открыть";
            const img = document.createElement("img");
            img.src = item.src;
            img.alt = "";
            btn.appendChild(img);
            btn.addEventListener("click", () => {
              ctx.store.patch({ activeImageId: item.id });
            });
            filmstripEl.appendChild(btn);
          }
        }
      } else {
        filmstripEl.hidden = true;
        lastFilmstripKey = "";
      }
    }

    return {
      update,
      destroy() {
        container.textContent = "";
      },
    };
  },
};
