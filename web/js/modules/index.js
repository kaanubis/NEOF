/**
 * Central Module Registration.
 *
 * To add a new UI feature later (Sampler, Seed, Hires Fix, img2img, etc.):
 * 1. Create web/js/modules/<your_module>.js
 * 2. Import and call registry.registerModule(...) below.
 */

import { registry } from "../registry.js";
import { modelSelectorModule } from "./model_selector.js";
import { promptsModule } from "./prompts.js";
import { dimensionsModule } from "./dimensions.js";
import { samplingModule } from "./sampling.js";
import { loraPanelModule } from "./lora_panel.js";
import { galleryModule } from "./gallery.js";

export function registerAllModules() {
  // Tabs (add img2img, extras, etc. here when needed)
  registry.registerTab({
    id: "txt2img",
    label: "txt2img",
    order: 10,
  });

  // Left control panels for txt2img
  registry.registerModule(modelSelectorModule);
  registry.registerModule(promptsModule);
  registry.registerModule(dimensionsModule);
  registry.registerModule(samplingModule);
  registry.registerModule(loraPanelModule);

  // Right output stage
  registry.registerModule(galleryModule);
}
