/**
 * Forge Neo API Client (talks through local/remote server.py proxy at /api/*).
 * Generic sdapi() method is ready for future modules (samplers, img2img, etc.).
 */

async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!res.ok) {
    const msg =
      (data && (data.detail || data.error || data.errors)) ||
      `HTTP ${res.status} ${res.statusText}`;
    const err = new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export const api = {
  getHealth() {
    return request("/api/health");
  },

  updateConfig(patch) {
    return request("/api/config", {
      method: "POST",
      body: JSON.stringify(patch),
    });
  },

  getFamilies() {
    return request("/api/families");
  },

  getModels() {
    return request("/api/models");
  },

  refreshModels() {
    return request("/api/models/refresh", {
      method: "POST",
      body: "{}",
    });
  },

  fetchModelCivitai(model) {
    return request("/api/models/civitai", {
      method: "POST",
      body: JSON.stringify({
        title: model.title,
        sha256: model.sha256 || "",
        filename: model.filename || "",
      }),
    });
  },

  saveModelOverride(payload) {
    return request("/api/models/override", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getLoras() {
    return request("/api/loras");
  },

  refreshLoras() {
    return request("/api/loras/refresh", {
      method: "POST",
      body: "{}",
    });
  },

  getOptions() {
    return request("/api/options");
  },

  setOptions(optionsPatch) {
    return request("/api/options", {
      method: "POST",
      body: JSON.stringify(optionsPatch),
    });
  },

  txt2img(payload) {
    return request("/api/txt2img", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getProgress(skipCurrentImage = false) {
    return request(`/api/progress?skip_current_image=${skipCurrentImage ? "true" : "false"}`);
  },

  interrupt() {
    return request("/api/interrupt", {
      method: "POST",
      body: "{}",
    });
  },

  /**
   * Direct passthrough for future modules:
   * e.g. api.sdapi("GET", "/v1/samplers") or api.sdapi("POST", "/v1/img2img", payload)
   */
  sdapi(method, v1Path, body = null) {
    const clean = v1Path.startsWith("/") ? v1Path : `/${v1Path}`;
    return request(`/api/sdapi${clean}`, {
      method,
      body: body != null ? JSON.stringify(body) : undefined,
    });
  },
};
