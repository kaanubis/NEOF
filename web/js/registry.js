/**
 * Modular UI Registry.
 *
 * How to add a new UI element later:
 * 1. Create a file in web/js/modules/<feature>.js exporting a module definition:
 *    {
 *      id: "sampler",
 *      tab: "txt2img",         // or "all"
 *      slot: "controls",       // "controls" | "stage"
 *      order: 45,              // visual ordering inside the slot
 *      defaults: { sampler_name: "Euler" },
 *      mount(container, ctx) { ... return { update(state), destroy() } },
 *      buildPayload(params, payload) { payload.sampler_name = params.sampler_name; },
 *    }
 * 2. Import and register it in web/js/modules/index.js.
 */

class UIRegistry {
  constructor() {
    this.tabs = [];
    this.modules = [];
  }

  registerTab(tab) {
    this.tabs.push(tab);
    this.tabs.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  registerModule(mod) {
    this.modules.push(mod);
    this.modules.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  getTabs() {
    return this.tabs;
  }

  getModulesFor(tabId, slot) {
    return this.modules.filter(
      (m) => m.slot === slot && (m.tab === tabId || m.tab === "all")
    );
  }

  buildPayload(tabId, params) {
    const payload = {
      batch_size: 1,
    };
    for (const mod of this.modules) {
      if ((mod.tab === tabId || mod.tab === "all") && typeof mod.buildPayload === "function") {
        mod.buildPayload(params, payload);
      }
    }
    return payload;
  }
}

export const registry = new UIRegistry();
