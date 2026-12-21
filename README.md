# FNEO Studio — кастомный GUI для Stable Diffusion Forge Neo (без Gradio)

Лёгкий модульный веб-интерфейс для локальной и удалённой работы с **Stable Diffusion Forge Neo** (`T:\_ais\FNEO`) без запуска Gradio.

## Как это работает

- **Forge Neo** запускается в headless-режиме (`--nowebui --api --port 7861`) только на `127.0.0.1` — интерфейс Gradio не поднимается и не торчит в сеть.
- **`server.py`** (только стандартная библиотека Python 3, никаких `pip install` — использует готовый `venv` из `T:\_ais\FNEO`) отдаёт веб-интерфейс на `0.0.0.0:7870` и проксирует `/api/*` → Forge Neo `/sdapi/v1/*`.
- **Фронтенд** написан на чистых ES-модулях без сборки (Node.js/npm не нужны). Чтобы добавить новый элемент интерфейса, достаточно создать один JS-файл и зарегистрировать его одной строкой.

## Установка и запуск на Windows

1. Скопируйте папку `fneo-gui` в любое удобное место (например, `T:\_ais\FNEO\custom-gui\` или `T:\_ais\fneo-gui\`).
2. Проверьте путь в `config.json` и `start_forge_headless.bat` (по умолчанию уже указано `T:\_ais\FNEO`).
3. Запустите:
   - **`start_all.bat`** — поднимет Forge Neo без Gradio (`127.0.0.1:7861`) и GUI-сервер (`0.0.0.0:7870`), затем откроет браузер.
   - **`start_forge_headless.bat`** — запуск только Forge Neo API без Gradio.
   - **`start_gui_only.bat`** — запуск только GUI-сервера (если Forge Neo уже запущен).

## Локальный и удалённый доступ

- **На этом ПК:** `http://127.0.0.1:7870`
- **По локальной сети (телефон / планшет / другой ПК):** `http://<IP-вашего-ПК>:7870` (точный адрес печатается в консоли при запуске; при необходимости откройте TCP-порт `7870` в Брандмауэре Windows).
- **Удалённо через интернет:** рекомендуемый безопасный вариант — **Tailscale / WireGuard** или HTTPS reverse proxy (Caddy/Nginx) + пароль в `config.json`:
  ```json
  {
    "auth": "user:strong-password"
  }
  ```

## Текущий набор возможностей (txt2img)

- **Умный выбор модели**:
  - Автоматически определяет семейство (`SD 1.5`, `SDXL`, `Pony`, `Illustrious`, `Flux`, `Z-Image`) и подвариант (`Turbo`, `Base`, `Dev`, `Schnell`, `Lightning`) по `.civitai.info`, `.json`, заголовку `.safetensors` (без загрузки весов) и имени/папке.
  - Показывает оптимальные параметры семейства и **рекомендации автора конкретной модели** (из локальных `.civitai.info` / `.json` / `.txt` или по кнопке **Civitai** через SHA256-хеш с локальным кэшированием в `data/civitai_cache.json`).
  - Предупреждает, если текущие `Steps` / `CFG` выходят за оптимум модели; кнопка **Применить параметры** (+ тумблер **Авто**) и ручное переопределение профиля (`data/model_overrides.json`).
  - Быстрые чипы триггер-слов / quality-тегов и рекомендованного негатива.
- **Фильтрация LoRA по семейству модели**:
  - Показывает только LoRA, совместимые с текущей моделью (плюс опция `+ SDXL` для Pony/Illustrious и `Все`).
  - Автоматически отключает несовместимые LoRA при смене семейства модели, подставляет `<lora:alias:weight>` в промт и даёт кликабельные триггеры.
- Промт и негативный промт (`Ctrl+Enter` для генерации)
- Размер изображения (ширина × высота, кнопка обмена и пресеты, адаптирующиеся под семейство модели)
- Шаги (`steps`), `CFG Scale` и количество генераций (`n_iter`)
- Живой прогресс-бар + превью во время генерации + кнопка остановки
- Галерея текущей сессии, полноразмерный просмотр и скачивание PNG

## Как добавлять новые элементы интерфейса

Архитектура построена на реестре модулей (`web/js/registry.js`). Чтобы добавить, например, **Seed** или **Sampler**:

1. Создайте файл `web/js/modules/seed.js`:
   ```js
   export const seedModule = {
     id: "seed",
     tab: "txt2img",
     slot: "controls",
     order: 45, // порядок отображения в левой колонке

     mount(container, ctx) {
       const section = document.createElement("section");
       section.className = "control-section";
       section.innerHTML = `
         <div class="field">
           <label class="field-label" for="input-seed">Seed (-1 = случайный)</label>
           <input id="input-seed" class="num-input" type="number" value="-1" />
         </div>
       `;
       container.appendChild(section);
       const input = section.querySelector("#input-seed");
       input.addEventListener("change", () => {
         ctx.store.setParam("seed", parseInt(input.value, 10) || -1);
       });
       return { update() {}, destroy() { section.remove(); } };
     },

     buildPayload(params, payload) {
       if (params.seed != null) payload.seed = params.seed;
     },
   };
   ```
2. Зарегистрируйте модуль в `web/js/modules/index.js`:
   ```js
   import { seedModule } from "./seed.js";
   // внутри registerAllModules():
   registry.registerModule(seedModule);
   ```
3. Обновите страницу в браузере — всё заработает без сборки.

Для любых будущих эндпоинтов Forge Neo (например, `/sdapi/v1/samplers`, `/sdapi/v1/loras`, `/sdapi/v1/img2img`) в `server.py` и `api.js` уже встроен универсальный прокси:
```js
const samplers = await ctx.api.sdapi("GET", "/v1/samplers");
```

## Демо-режим (без GPU / без запущенного Forge Neo)

Для проверки интерфейса без запущенного Forge Neo:
```bash
python server.py --mock
```
