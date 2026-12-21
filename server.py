#!/usr/bin/env python3
"""
FNEO Studio — Lightweight local & remote GUI server for Stable Diffusion Forge Neo.

Features:
- Zero external dependencies (Python 3.10+ stdlib only — runs inside Forge Neo's own venv).
- Serves static web UI on 0.0.0.0:7870 (local + LAN/remote access).
- Proxies /api/* to Forge Neo's headless /sdapi/v1/* API (no Gradio required, no CORS issues).
- Optional HTTP Basic Auth for safe remote access.
- Built-in --mock mode for UI testing without a running GPU backend.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import hmac
import json
import math
import mimetypes
import os
import socket
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from model_intel import FAMILY_ORDER, FAMILY_PROFILES, ModelIntelService


BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web"
DATA_DIR = BASE_DIR / "data"
DEFAULT_CONFIG_PATH = BASE_DIR / "config.json"


# ---------------------------------------------------------------------------
# Pure-Python minimal PNG generator (for --mock mode, zero external deps)
# ---------------------------------------------------------------------------

def _make_png_bytes(width: int, height: int, seed: int, progress: float = 1.0) -> bytes:
    """Generate a smooth procedural gradient PNG in pure Python."""
    w = max(64, min(width, 512))
    h = max(64, min(height, 512))
    # Preserve aspect ratio when downscaling mock preview
    if width > 512 or height > 512:
        scale = 512 / max(width, height)
        w = max(64, int(width * scale))
        h = max(64, int(height * scale))

    hue_a = (seed * 37) % 360
    hue_b = (hue_a + 110 + (seed % 70)) % 360

    def hsv_to_rgb(hue_deg: float, s: float, v: float) -> tuple[int, int, int]:
        c = v * s
        x = c * (1 - abs((hue_deg / 60.0) % 2 - 1))
        m = v - c
        if hue_deg < 60:
            r, g, b = c, x, 0.0
        elif hue_deg < 120:
            r, g, b = x, c, 0.0
        elif hue_deg < 180:
            r, g, b = 0.0, c, x
        elif hue_deg < 240:
            r, g, b = 0.0, x, c
        elif hue_deg < 300:
            r, g, b = x, 0.0, c
        else:
            r, g, b = c, 0.0, x
        return int((r + m) * 255), int((g + m) * 255), int((b + m) * 255)

    r1, g1, b1 = hsv_to_rgb(hue_a, 0.55, 0.35 + 0.45 * progress)
    r2, g2, b2 = hsv_to_rgb(hue_b, 0.65, 0.25 + 0.55 * progress)

    raw = bytearray()
    cx, cy = w * (0.35 + (seed % 30) / 100.0), h * (0.35 + ((seed // 7) % 30) / 100.0)
    max_dist = math.hypot(w, h) * 0.65

    for y in range(h):
        raw.append(0)  # PNG filter type 0 (None)
        ty = y / max(1, h - 1)
        for x in range(w):
            tx = x / max(1, w - 1)
            d = math.hypot(x - cx, y - cy) / max_dist
            glow = max(0.0, 1.0 - d) ** 2
            t = 0.5 * tx + 0.5 * ty
            r = int(min(255, r1 * (1 - t) + r2 * t + glow * 95 * progress))
            g = int(min(255, g1 * (1 - t) + g2 * t + glow * 75 * progress))
            b = int(min(255, b1 * (1 - t) + b2 * t + glow * 55 * progress))
            raw.extend((r, g, b))

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)

    ihdr = struct.pack("!IIBBBBB", w, h, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=6)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


# ---------------------------------------------------------------------------
# Built-in Mock Forge Neo Backend (used only when --mock is passed)
# ---------------------------------------------------------------------------

class MockForgeBackend:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.models = [
            {
                "title": "juggernautXL_ragnarokBy.safetensors [dd08fa32f9]",
                "model_name": "juggernautXL_ragnarokBy",
                "hash": "dd08fa32f9",
                "sha256": "dd08fa32f9000000000000000000000000000000000000000000000000000001",
                "filename": "T:\\_ais\\FNEO\\models\\Stable-diffusion\\SDXL\\juggernautXL_ragnarokBy.safetensors",
            },
            {
                "title": "autismMixSDXL_autismMixPony.safetensors [821aa5537f]",
                "model_name": "autismMixSDXL_autismMixPony",
                "hash": "821aa5537f",
                "sha256": "821aa5537f000000000000000000000000000000000000000000000000000002",
                "filename": "T:\\_ais\\FNEO\\models\\Stable-diffusion\\Pony\\autismMixSDXL_autismMixPony.safetensors",
            },
            {
                "title": "waiNSFWIllustrious_v160.safetensors [7f8e9d0c1b]",
                "model_name": "waiNSFWIllustrious_v160",
                "hash": "7f8e9d0c1b",
                "sha256": "7f8e9d0c1b000000000000000000000000000000000000000000000000000003",
                "filename": "T:\\_ais\\FNEO\\models\\Stable-diffusion\\Illustrious\\waiNSFWIllustrious_v160.safetensors",
            },
            {
                "title": "flux1-dev-fp8.safetensors [a1b2c3d4e5]",
                "model_name": "flux1-dev-fp8",
                "hash": "a1b2c3d4e5",
                "sha256": "a1b2c3d4e5000000000000000000000000000000000000000000000000000004",
                "filename": "T:\\_ais\\FNEO\\models\\Stable-diffusion\\Flux\\flux1-dev-fp8.safetensors",
            },
            {
                "title": "z-image-turbo-fp8.safetensors [99aa11bb22]",
                "model_name": "z-image-turbo-fp8",
                "hash": "99aa11bb22",
                "sha256": "99aa11bb22000000000000000000000000000000000000000000000000000005",
                "filename": "T:\\_ais\\FNEO\\models\\Stable-diffusion\\ZImage\\z-image-turbo-fp8.safetensors",
            },
            {
                "title": "z-image-base-fp8.safetensors [88cc22dd33]",
                "model_name": "z-image-base-fp8",
                "hash": "88cc22dd33",
                "sha256": "88cc22dd33000000000000000000000000000000000000000000000000000006",
                "filename": "T:\\_ais\\FNEO\\models\\Stable-diffusion\\ZImage\\z-image-base-fp8.safetensors",
            },
            {
                "title": "dreamshaper_8.safetensors [879db523c3]",
                "model_name": "dreamshaper_8",
                "hash": "879db523c3",
                "sha256": "879db523c3000000000000000000000000000000000000000000000000000007",
                "filename": "T:\\_ais\\FNEO\\models\\Stable-diffusion\\SD15\\dreamshaper_8.safetensors",
            },
        ]
        self.loras = [
            {
                "name": "detail_tweaker_sd15",
                "alias": "detail_tweaker_sd15",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\SD15\\detail_tweaker_sd15.safetensors",
                "metadata": {"ss_base_model_version": "sd_v1"},
                "_mock_family": "sd",
                "_mock_triggers": [],
                "_mock_weight": 0.7,
            },
            {
                "name": "epi_noiseoffset_v2",
                "alias": "epi_noiseoffset_v2",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\SD15\\epi_noiseoffset_v2.safetensors",
                "metadata": {"ss_base_model_version": "sd_v1"},
                "_mock_family": "sd",
                "_mock_triggers": ["dark lighting"],
                "_mock_weight": 0.65,
            },
            {
                "name": "add_detail_xl",
                "alias": "add_detail_xl",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\SDXL\\add_detail_xl.safetensors",
                "metadata": {"ss_base_model_version": "sdxl_base_v1-0"},
                "_mock_family": "sdxl",
                "_mock_triggers": ["highly detailed"],
                "_mock_weight": 0.75,
            },
            {
                "name": "cinematic_noir_xl",
                "alias": "cinematic_noir_xl",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\SDXL\\cinematic_noir_xl.safetensors",
                "metadata": {"ss_base_model_version": "sdxl_base_v1-0"},
                "_mock_family": "sdxl",
                "_mock_triggers": ["noir film still", "dramatic shadows"],
                "_mock_weight": 0.85,
            },
            {
                "name": "pony_anime_lineart_v3",
                "alias": "pony_anime_lineart_v3",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\Pony\\pony_anime_lineart_v3.safetensors",
                "metadata": {"ss_sd_model_name": "ponyDiffusionV6XL"},
                "_mock_family": "pony",
                "_mock_triggers": ["crisp lineart", "cel shading"],
                "_mock_weight": 0.8,
            },
            {
                "name": "pony_cyber_armor",
                "alias": "pony_cyber_armor",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\Pony\\pony_cyber_armor.safetensors",
                "metadata": {"ss_sd_model_name": "ponyDiffusionV6XL"},
                "_mock_family": "pony",
                "_mock_triggers": ["cybernetic armor", "glowing visor"],
                "_mock_weight": 0.9,
            },
            {
                "name": "ilxl_watercolor_dream",
                "alias": "ilxl_watercolor_dream",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\Illustrious\\ilxl_watercolor_dream.safetensors",
                "metadata": {"ss_sd_model_name": "illustriousXL_v10"},
                "_mock_family": "illustrious",
                "_mock_triggers": ["watercolor medium", "soft brush strokes"],
                "_mock_weight": 0.8,
            },
            {
                "name": "noobai_neon_portraits",
                "alias": "noobai_neon_portraits",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\Illustrious\\noobai_neon_portraits.safetensors",
                "metadata": {"ss_sd_model_name": "NoobAI-XL"},
                "_mock_family": "illustrious",
                "_mock_triggers": ["neon rim light", "chromatic glow"],
                "_mock_weight": 0.75,
            },
            {
                "name": "flux_amateur_photo_v6",
                "alias": "flux_amateur_photo_v6",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\Flux\\flux_amateur_photo_v6.safetensors",
                "metadata": {"ss_network_module": "networks.lora_flux"},
                "_mock_family": "flux",
                "_mock_triggers": ["candid 35mm photo", "natural skin"],
                "_mock_weight": 0.7,
            },
            {
                "name": "flux_retro_scifi_poster",
                "alias": "flux_retro_scifi_poster",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\Flux\\flux_retro_scifi_poster.safetensors",
                "metadata": {"ss_network_module": "networks.lora_flux"},
                "_mock_family": "flux",
                "_mock_triggers": ["1970s sci-fi book cover"],
                "_mock_weight": 0.85,
            },
            {
                "name": "zimage_film_grain_realism",
                "alias": "zimage_film_grain_realism",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\ZImage\\zimage_film_grain_realism.safetensors",
                "metadata": {"modelspec.architecture": "z-image-turbo"},
                "_mock_family": "zimage",
                "_mock_triggers": ["35mm kodak film", "subtle grain"],
                "_mock_weight": 0.75,
            },
            {
                "name": "zimage_concept_architecture",
                "alias": "zimage_concept_architecture",
                "path": "T:\\_ais\\FNEO\\models\\Lora\\ZImage\\zimage_concept_architecture.safetensors",
                "metadata": {"modelspec.architecture": "z-image"},
                "_mock_family": "zimage",
                "_mock_triggers": ["brutalist concrete", "architectural render"],
                "_mock_weight": 0.8,
            },
        ]
        self.current_model = self.models[0]["title"]
        self.progress = 0.0
        self.eta_relative = 0.0
        self.sampling_step = 0
        self.sampling_steps = 0
        self.job_no = 0
        self.job_count = 0
        self.interrupted = False
        self.active = False
        self.current_image: str | None = None

    def handle(self, method: str, path: str, body: dict[str, Any] | None) -> tuple[int, Any]:
        if path == "/sdapi/v1/sd-models" and method == "GET":
            return 200, self.models

        if path == "/sdapi/v1/refresh-checkpoints" and method == "POST":
            return 200, {}

        if path == "/sdapi/v1/loras" and method == "GET":
            return 200, self.loras

        if path == "/sdapi/v1/refresh-loras" and method == "POST":
            return 200, {}

        if path == "/sdapi/v1/options" and method == "GET":
            return 200, {"sd_model_checkpoint": self.current_model}

        if path == "/sdapi/v1/options" and method == "POST":
            if body and "sd_model_checkpoint" in body:
                time.sleep(0.25)
                self.current_model = str(body["sd_model_checkpoint"])
            return 200, None

        if path == "/sdapi/v1/interrupt" and method == "POST":
            self.interrupted = True
            return 200, {}

        if path.startswith("/sdapi/v1/progress") and method == "GET":
            return 200, {
                "progress": self.progress,
                "eta_relative": self.eta_relative,
                "state": {
                    "skipped": False,
                    "interrupted": self.interrupted,
                    "job": "txt2img" if self.active else "",
                    "job_count": self.job_count,
                    "job_no": self.job_no,
                    "sampling_step": self.sampling_step,
                    "sampling_steps": self.sampling_steps,
                },
                "current_image": self.current_image,
            }

        if path == "/sdapi/v1/txt2img" and method == "POST":
            payload = body or {}
            width = int(payload.get("width", 1024))
            height = int(payload.get("height", 1024))
            steps = max(1, int(payload.get("steps", 20)))
            cfg_scale = float(payload.get("cfg_scale", 7.0))
            n_iter = max(1, int(payload.get("n_iter", 1)))
            prompt = str(payload.get("prompt", ""))
            negative_prompt = str(payload.get("negative_prompt", ""))
            base_seed = int(payload.get("seed", -1))
            if base_seed < 0:
                base_seed = int(time.time() * 1000) % 2147483647

            images: list[str] = []
            seeds: list[int] = []
            with self._lock:
                self.active = True
                self.interrupted = False
                self.job_count = n_iter
                self.sampling_steps = steps
                total_ticks = max(1, n_iter * min(steps, 10))
                tick = 0

                try:
                    for idx in range(n_iter):
                        if self.interrupted:
                            break
                        self.job_no = idx
                        seed = base_seed + idx
                        sim_ticks = min(steps, 10)
                        for s in range(1, sim_ticks + 1):
                            if self.interrupted:
                                break
                            tick += 1
                            self.sampling_step = max(1, round(s * steps / sim_ticks))
                            self.progress = min(0.99, tick / total_ticks)
                            self.eta_relative = round((total_ticks - tick) * 0.12, 1)
                            if s in (sim_ticks // 2, sim_ticks):
                                preview = _make_png_bytes(width, height, seed, progress=s / sim_ticks)
                                self.current_image = base64.b64encode(preview).decode("ascii")
                            time.sleep(0.1)

                        if not self.interrupted:
                            png = _make_png_bytes(width, height, seed, progress=1.0)
                            images.append(base64.b64encode(png).decode("ascii"))
                            seeds.append(seed)
                finally:
                    self.active = False
                    self.progress = 0.0
                    self.eta_relative = 0.0
                    self.current_image = None

            info = {
                "prompt": prompt,
                "negative_prompt": negative_prompt,
                "seed": seeds[0] if seeds else base_seed,
                "all_seeds": seeds,
                "width": width,
                "height": height,
                "steps": steps,
                "cfg_scale": cfg_scale,
                "sampler_name": payload.get("sampler_name"),
                "scheduler": payload.get("scheduler"),
                "sd_model_name": self.current_model,
            }
            return 200, {
                "images": images,
                "parameters": payload,
                "info": json.dumps(info, ensure_ascii=False),
            }

        return 404, {"detail": f"Mock endpoint not found: {path}"}


# ---------------------------------------------------------------------------
# Runtime Configuration & Proxy Client
# ---------------------------------------------------------------------------

class AppState:
    def __init__(self, config: dict[str, Any], mock: bool = False) -> None:
        self.forge_url: str = str(config.get("forge_url", "http://127.0.0.1:7861")).rstrip("/")
        self.forge_auth: str = str(config.get("forge_auth", "")).strip()
        self.auth: str = str(config.get("auth", "")).strip()
        self.forge_dir: str = str(config.get("forge_dir", r"T:\_ais\FNEO"))
        self.save_images_on_server: bool = bool(config.get("save_images_on_server", True))
        self.mock = mock
        self.mock_backend = MockForgeBackend() if mock else None
        self.intel = ModelIntelService(DATA_DIR, forge_dir=self.forge_dir)
        self._config_lock = threading.Lock()

    def set_forge_url(self, new_url: str) -> None:
        parsed = urllib.parse.urlparse(new_url.strip())
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError("Invalid Forge API URL. Expected http://host:port or https://host:port")
        with self._config_lock:
            self.forge_url = new_url.strip().rstrip("/")

    def forward_to_forge(
        self,
        method: str,
        sdapi_path: str,
        body: bytes | None = None,
        timeout: float | None = 30.0,
    ) -> tuple[int, bytes, str]:
        if self.mock and self.mock_backend is not None:
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            status, result = self.mock_backend.handle(method, sdapi_path, parsed_body)
            payload = json.dumps(result, ensure_ascii=False).encode("utf-8")
            return status, payload, "application/json; charset=utf-8"

        with self._config_lock:
            base = self.forge_url
            forge_auth = self.forge_auth

        url = f"{base}{sdapi_path}"
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if forge_auth:
            token = base64.b64encode(forge_auth.encode("utf-8")).decode("ascii")
            headers["Authorization"] = f"Basic {token}"

        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                resp_body = resp.read()
                content_type = resp.headers.get("Content-Type", "application/json; charset=utf-8")
                return resp.status, resp_body, content_type
        except urllib.error.HTTPError as exc:
            err_body = exc.read()
            content_type = exc.headers.get("Content-Type", "application/json; charset=utf-8")
            return exc.code, err_body, content_type
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            err = {
                "error": "forge_unreachable",
                "detail": f"Cannot reach Forge Neo API at {base}: {exc}",
            }
            return 502, json.dumps(err, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8"


# ---------------------------------------------------------------------------
# HTTP Request Handler
# ---------------------------------------------------------------------------

def make_handler(app: AppState) -> type[BaseHTTPRequestHandler]:
    class FneoRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep progress polling quiet so console stays readable
            if args and isinstance(args[0], str) and "/api/progress" in args[0]:
                return
            super().log_message(format, *args)

        def _send_bytes(
            self,
            status: int,
            data: bytes,
            content_type: str = "application/json; charset=utf-8",
            extra_headers: dict[str, str] | None = None,
        ) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def _send_json(self, status: int, payload: Any) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self._send_bytes(status, raw, "application/json; charset=utf-8")

        def _check_auth(self) -> bool:
            if not app.auth:
                return True
            header = self.headers.get("Authorization", "")
            if not header.startswith("Basic "):
                self._send_bytes(
                    HTTPStatus.UNAUTHORIZED,
                    b'{"error":"unauthorized"}',
                    extra_headers={"WWW-Authenticate": 'Basic realm="FNEO Studio"'},
                )
                return False
            try:
                decoded = base64.b64decode(header[6:].strip()).decode("utf-8")
            except (binascii.Error, UnicodeDecodeError):
                self._send_bytes(
                    HTTPStatus.UNAUTHORIZED,
                    b'{"error":"unauthorized"}',
                    extra_headers={"WWW-Authenticate": 'Basic realm="FNEO Studio"'},
                )
                return False
            if not hmac.compare_digest(decoded, app.auth):
                self._send_bytes(
                    HTTPStatus.UNAUTHORIZED,
                    b'{"error":"unauthorized"}',
                    extra_headers={"WWW-Authenticate": 'Basic realm="FNEO Studio"'},
                )
                return False
            return True

        def _read_body(self) -> bytes:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return b""
            return self.rfile.read(length)

        def _serve_static(self, req_path: str) -> None:
            clean = urllib.parse.unquote(req_path.split("?", 1)[0])
            if clean == "/" or clean == "":
                clean = "/index.html"
            rel = clean.lstrip("/")
            target = (WEB_DIR / rel).resolve()

            # Prevent directory traversal outside WEB_DIR
            try:
                target.relative_to(WEB_DIR.resolve())
            except ValueError:
                self._send_json(403, {"error": "forbidden"})
                return

            if not target.is_file():
                self._send_json(404, {"error": "not_found"})
                return

            mime, _ = mimetypes.guess_type(str(target))
            if target.suffix == ".js":
                mime = "application/javascript; charset=utf-8"
            elif target.suffix == ".css":
                mime = "text/css; charset=utf-8"
            elif target.suffix == ".html":
                mime = "text/html; charset=utf-8"
            elif not mime:
                mime = "application/octet-stream"

            data = target.read_bytes()
            self._send_bytes(200, data, mime)

        def do_GET(self) -> None:
            if not self._check_auth():
                return

            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path

            if path == "/api/health":
                code, raw, _ = app.forward_to_forge("GET", "/sdapi/v1/options", timeout=4.0)
                connected = code == 200
                current_model = None
                if connected:
                    try:
                        opts = json.loads(raw.decode("utf-8"))
                        current_model = opts.get("sd_model_checkpoint")
                    except Exception:
                        pass
                self._send_json(
                    200,
                    {
                        "connected": connected,
                        "mock": app.mock,
                        "forge_url": app.forge_url,
                        "forge_dir": app.forge_dir,
                        "save_images_on_server": app.save_images_on_server,
                        "current_model": current_model,
                    },
                )
                return

            if path == "/api/families":
                self._send_json(200, {"order": FAMILY_ORDER, "profiles": FAMILY_PROFILES})
                return

            if path == "/api/models":
                code, raw, ctype = app.forward_to_forge("GET", "/sdapi/v1/sd-models", timeout=15.0)
                if code != 200:
                    self._send_bytes(code, raw, ctype)
                    return
                try:
                    raw_models = json.loads(raw.decode("utf-8"))
                    if isinstance(raw_models, list):
                        enriched = [app.intel.enrich_model(m, mock=app.mock) for m in raw_models]
                        self._send_json(200, enriched)
                        return
                except Exception:
                    pass
                self._send_bytes(code, raw, ctype)
                return

            if path == "/api/loras":
                code, raw, ctype = app.forward_to_forge("GET", "/sdapi/v1/loras", timeout=20.0)
                if code != 200:
                    self._send_bytes(code, raw, ctype)
                    return
                try:
                    raw_loras = json.loads(raw.decode("utf-8"))
                    if isinstance(raw_loras, list):
                        enriched = [app.intel.enrich_lora(item, mock=app.mock) for item in raw_loras]
                        self._send_json(200, enriched)
                        return
                except Exception:
                    pass
                self._send_bytes(code, raw, ctype)
                return

            if path == "/api/options":
                code, raw, ctype = app.forward_to_forge("GET", "/sdapi/v1/options", timeout=15.0)
                self._send_bytes(code, raw, ctype)
                return

            if path == "/api/progress":
                query = f"?{parsed.query}" if parsed.query else "?skip_current_image=false"
                code, raw, ctype = app.forward_to_forge("GET", f"/sdapi/v1/progress{query}", timeout=5.0)
                self._send_bytes(code, raw, ctype)
                return

            # Generic passthrough for future modules (e.g. /api/sdapi/v1/samplers, /loras, /schedulers...)
            if path.startswith("/api/sdapi/"):
                sd_path = path[len("/api"):] + (f"?{parsed.query}" if parsed.query else "")
                code, raw, ctype = app.forward_to_forge("GET", sd_path, timeout=30.0)
                self._send_bytes(code, raw, ctype)
                return

            self._serve_static(self.path)

        def do_POST(self) -> None:
            if not self._check_auth():
                return

            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path
            raw_body = self._read_body()

            if path == "/api/config":
                try:
                    data = json.loads(raw_body.decode("utf-8") or "{}")
                    if "forge_url" in data and data["forge_url"]:
                        app.set_forge_url(str(data["forge_url"]))
                    if "save_images_on_server" in data:
                        app.save_images_on_server = bool(data["save_images_on_server"])
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "forge_url": app.forge_url,
                            "save_images_on_server": app.save_images_on_server,
                        },
                    )
                except Exception as exc:
                    self._send_json(400, {"error": str(exc)})
                return

            if path == "/api/models/refresh":
                code, raw, ctype = app.forward_to_forge(
                    "POST", "/sdapi/v1/refresh-checkpoints", b"{}", timeout=30.0
                )
                self._send_bytes(code, raw, ctype)
                return

            if path == "/api/models/civitai":
                try:
                    data = json.loads(raw_body.decode("utf-8") or "{}")
                    parsed_civ = app.intel.fetch_civitai_by_hash(
                        title=str(data.get("title") or ""),
                        sha256=str(data.get("sha256") or ""),
                        filename=str(data.get("filename") or ""),
                        mock=app.mock,
                    )
                    self._send_json(200, {"ok": True, "civitai": parsed_civ})
                except Exception as exc:
                    self._send_json(400, {"error": str(exc)})
                return

            if path == "/api/models/override":
                try:
                    data = json.loads(raw_body.decode("utf-8") or "{}")
                    key = str(data.get("key") or "").strip()
                    if not key:
                        raise ValueError("Missing model/LoRA key")
                    entry = app.intel.save_override(
                        key=key,
                        family=data.get("family"),
                        recommended=data.get("recommended"),
                        notes=data.get("notes"),
                    )
                    self._send_json(200, {"ok": True, "override": entry})
                except Exception as exc:
                    self._send_json(400, {"error": str(exc)})
                return

            if path == "/api/loras/refresh":
                code, raw, ctype = app.forward_to_forge(
                    "POST", "/sdapi/v1/refresh-loras", b"{}", timeout=30.0
                )
                self._send_bytes(code, raw, ctype)
                return

            if path == "/api/options":
                # Model loading can take time (especially Flux / SDXL first hash)
                code, raw, ctype = app.forward_to_forge(
                    "POST", "/sdapi/v1/options", raw_body or b"{}", timeout=600.0
                )
                self._send_bytes(code, raw, ctype)
                return

            if path == "/api/txt2img":
                try:
                    payload = json.loads(raw_body.decode("utf-8") or "{}")
                except json.JSONDecodeError as exc:
                    self._send_json(400, {"error": f"Invalid JSON: {exc}"})
                    return

                payload.setdefault("send_images", True)
                payload.setdefault("save_images", app.save_images_on_server)
                encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                # Generation can run for minutes on multi-image batches
                code, raw, ctype = app.forward_to_forge(
                    "POST", "/sdapi/v1/txt2img", encoded, timeout=1800.0
                )
                self._send_bytes(code, raw, ctype)
                return

            if path == "/api/interrupt":
                code, raw, ctype = app.forward_to_forge(
                    "POST", "/sdapi/v1/interrupt", b"{}", timeout=10.0
                )
                self._send_bytes(code, raw, ctype)
                return

            # Generic passthrough for future modules (img2img, extra-single-image, etc.)
            if path.startswith("/api/sdapi/"):
                sd_path = path[len("/api"):] + (f"?{parsed.query}" if parsed.query else "")
                code, raw, ctype = app.forward_to_forge(
                    "POST", sd_path, raw_body or b"{}", timeout=1800.0
                )
                self._send_bytes(code, raw, ctype)
                return

            self._send_json(404, {"error": "not_found"})

    return FneoRequestHandler


def _get_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def load_config(path: Path) -> dict[str, Any]:
    if path.is_file():
        with path.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    return {}


def main() -> None:
    parser = argparse.ArgumentParser(description="FNEO Studio — Custom GUI server for Forge Neo")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG_PATH, help="Path to config.json")
    parser.add_argument("--host", type=str, default=None, help="Bind host (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=None, help="Bind port (default: 7870)")
    parser.add_argument("--forge-url", type=str, default=None, help="Forge Neo API URL (default: http://127.0.0.1:7861)")
    parser.add_argument("--auth", type=str, default=None, help="Optional Basic Auth user:password")
    parser.add_argument("--mock", action="store_true", help="Run with built-in mock Forge Neo backend")
    args = parser.parse_args()

    cfg = load_config(args.config)
    if args.host is not None:
        cfg["host"] = args.host
    if args.port is not None:
        cfg["port"] = args.port
    if args.forge_url is not None:
        cfg["forge_url"] = args.forge_url
    if args.auth is not None:
        cfg["auth"] = args.auth

    host = str(cfg.get("host", "0.0.0.0"))
    port = int(cfg.get("port", 7870))

    app = AppState(cfg, mock=args.mock)
    handler_cls = make_handler(app)
    server = ThreadingHTTPServer((host, port), handler_cls)
    server.daemon_threads = True

    lan_ip = _get_lan_ip()
    mode_label = "MOCK BACKEND" if args.mock else f"Forge Neo API -> {app.forge_url}"
    print("=" * 60)
    print(f" FNEO Studio GUI Server ({mode_label})")
    print(f" Local  : http://127.0.0.1:{port}")
    if host in ("0.0.0.0", "::"):
        print(f" Remote : http://{lan_ip}:{port}")
    if app.auth:
        print(" Auth   : HTTP Basic Auth ENABLED")
    print("=" * 60, flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down FNEO Studio...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
