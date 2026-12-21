"""
Model Intelligence Engine for FNEO Studio.

Responsibilities:
- Classify checkpoints and LoRAs into canonical families:
  sd (SD 1.5), sdxl, pony, illustrious, flux, zimage (plus unknown fallback).
- Read local metadata fast without loading model weights:
  - .safetensors JSON header (__metadata__ + tensor key signatures)
  - Companion .civitai.info, .json (A1111/Forge), .txt/.md files
  - Cached Civitai API hash lookups (data/civitai_cache.json)
  - User manual overrides (data/model_overrides.json)
- Extract author-recommended parameters (steps, CFG, sampler, scheduler,
  resolution, distilled CFG, clip skip, trigger words, prompt/negative hints).
"""

from __future__ import annotations

import hashlib
import html
import json
import re
import statistics
import struct
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


# ---------------------------------------------------------------------------
# Canonical Family Profiles
# ---------------------------------------------------------------------------

FAMILY_ORDER = ["sd", "sdxl", "pony", "illustrious", "flux", "zimage"]

FAMILY_PROFILES: dict[str, dict[str, Any]] = {
    "sd": {
        "id": "sd",
        "label": "SD 1.5",
        "short": "SD 1.5",
        "description": "Stable Diffusion 1.x (512–768px)",
        "recommended": {
            "width": 512,
            "height": 768,
            "steps": 25,
            "cfg_scale": 7.0,
            "sampler_name": "DPM++ 2M",
            "scheduler": "Karras",
            "distilled_cfg_scale": None,
            "clip_skip": 2,
            "steps_range": [18, 40],
            "cfg_range": [5.5, 9.0],
            "uses_negative_prompt": True,
            "prompt_hint": "masterpiece, best quality, detailed",
            "negative_hint": "lowres, bad anatomy, bad hands, blurry, worst quality, low quality",
        },
        "presets": [
            {"label": "512×512", "w": 512, "h": 512},
            {"label": "512×768", "w": 512, "h": 768},
            {"label": "768×512", "w": 768, "h": 512},
            {"label": "576×768", "w": 576, "h": 768},
            {"label": "768×768", "w": 768, "h": 768},
        ],
        "compatible_loras": ["sd"],
        "secondary_loras": [],
    },
    "sdxl": {
        "id": "sdxl",
        "label": "SDXL",
        "short": "SDXL",
        "description": "Stable Diffusion XL 1.0 (1024px)",
        "recommended": {
            "width": 1024,
            "height": 1024,
            "steps": 28,
            "cfg_scale": 6.5,
            "sampler_name": "DPM++ 2M",
            "scheduler": "Karras",
            "distilled_cfg_scale": None,
            "clip_skip": 1,
            "steps_range": [20, 40],
            "cfg_range": [4.5, 8.0],
            "uses_negative_prompt": True,
            "prompt_hint": "",
            "negative_hint": "blurry, low quality, deformed, watermark, text",
        },
        "presets": [
            {"label": "1024×1024", "w": 1024, "h": 1024},
            {"label": "832×1216", "w": 832, "h": 1216},
            {"label": "1216×832", "w": 1216, "h": 832},
            {"label": "896×1152", "w": 896, "h": 1152},
            {"label": "1344×768", "w": 1344, "h": 768},
        ],
        "compatible_loras": ["sdxl"],
        "secondary_loras": ["pony", "illustrious"],
    },
    "pony": {
        "id": "pony",
        "label": "Pony",
        "short": "Pony",
        "description": "Pony Diffusion V6 XL (score-теги, CLIP Skip 2)",
        "recommended": {
            "width": 832,
            "height": 1216,
            "steps": 25,
            "cfg_scale": 6.5,
            "sampler_name": "Euler a",
            "scheduler": "Karras",
            "distilled_cfg_scale": None,
            "clip_skip": 2,
            "steps_range": [20, 35],
            "cfg_range": [5.0, 8.0],
            "uses_negative_prompt": True,
            "prompt_hint": "score_9, score_8_up, score_7_up",
            "negative_hint": "score_6, score_5, score_4, worst quality, low quality, blurry",
        },
        "presets": [
            {"label": "832×1216", "w": 832, "h": 1216},
            {"label": "1024×1024", "w": 1024, "h": 1024},
            {"label": "1216×832", "w": 1216, "h": 832},
            {"label": "896×1152", "w": 896, "h": 1152},
            {"label": "1152×896", "w": 1152, "h": 896},
        ],
        "compatible_loras": ["pony"],
        "secondary_loras": ["sdxl"],
    },
    "illustrious": {
        "id": "illustrious",
        "label": "Illustrious",
        "short": "ILXL",
        "description": "Illustrious / NoobAI XL (Danbooru-теги, CLIP Skip 2)",
        "recommended": {
            "width": 832,
            "height": 1216,
            "steps": 28,
            "cfg_scale": 5.5,
            "sampler_name": "Euler a",
            "scheduler": "Automatic",
            "distilled_cfg_scale": None,
            "clip_skip": 2,
            "steps_range": [20, 35],
            "cfg_range": [4.0, 7.5],
            "uses_negative_prompt": True,
            "prompt_hint": "masterpiece, best quality, amazing quality",
            "negative_hint": "bad quality, worst quality, worst detail, sketch, censor",
        },
        "presets": [
            {"label": "832×1216", "w": 832, "h": 1216},
            {"label": "1024×1024", "w": 1024, "h": 1024},
            {"label": "1216×832", "w": 1216, "h": 832},
            {"label": "896×1152", "w": 896, "h": 1152},
            {"label": "1152×896", "w": 1152, "h": 896},
        ],
        "compatible_loras": ["illustrious"],
        "secondary_loras": ["sdxl"],
    },
    "flux": {
        "id": "flux",
        "label": "Flux",
        "short": "Flux",
        "description": "FLUX.1 / FLUX.2 DiT (CFG 1.0 + Distilled CFG 3.5)",
        "recommended": {
            "width": 1024,
            "height": 1024,
            "steps": 20,
            "cfg_scale": 1.0,
            "sampler_name": "Euler",
            "scheduler": "Simple",
            "distilled_cfg_scale": 3.5,
            "clip_skip": 1,
            "steps_range": [16, 30],
            "cfg_range": [1.0, 1.5],
            "uses_negative_prompt": False,
            "prompt_hint": "Естественное описание сцены на английском без весов и quality-тегов",
            "negative_hint": "",
        },
        "presets": [
            {"label": "1024×1024", "w": 1024, "h": 1024},
            {"label": "832×1216", "w": 832, "h": 1216},
            {"label": "1216×832", "w": 1216, "h": 832},
            {"label": "1344×768", "w": 1344, "h": 768},
            {"label": "768×1344", "w": 768, "h": 1344},
        ],
        "compatible_loras": ["flux"],
        "secondary_loras": [],
    },
    "zimage": {
        "id": "zimage",
        "label": "Z-Image",
        "short": "Z-Image",
        "description": "Z-Image S3-DiT (Turbo: 8 шагов CFG 1.0; Base: 28 шагов CFG 4.0)",
        "recommended": {
            "width": 1024,
            "height": 1024,
            "steps": 8,
            "cfg_scale": 1.0,
            "sampler_name": "Euler",
            "scheduler": "Simple",
            "distilled_cfg_scale": None,
            "clip_skip": 1,
            "steps_range": [4, 10],
            "cfg_range": [1.0, 2.0],
            "uses_negative_prompt": False,
            "prompt_hint": "Подробное описание сцены (объект, окружение, свет, камера, стиль)",
            "negative_hint": "",
        },
        "presets": [
            {"label": "1024×1024", "w": 1024, "h": 1024},
            {"label": "832×1216", "w": 832, "h": 1216},
            {"label": "1216×832", "w": 1216, "h": 832},
            {"label": "1344×768", "w": 1344, "h": 768},
            {"label": "768×1344", "w": 768, "h": 1344},
        ],
        "compatible_loras": ["zimage"],
        "secondary_loras": [],
    },
    "unknown": {
        "id": "unknown",
        "label": "Другое",
        "short": "Other",
        "description": "Неопределённое семейство (можно задать вручную)",
        "recommended": {
            "width": 1024,
            "height": 1024,
            "steps": 25,
            "cfg_scale": 7.0,
            "sampler_name": "Euler a",
            "scheduler": "Automatic",
            "distilled_cfg_scale": None,
            "clip_skip": 1,
            "steps_range": [15, 40],
            "cfg_range": [4.0, 8.5],
            "uses_negative_prompt": True,
            "prompt_hint": "",
            "negative_hint": "",
        },
        "presets": [
            {"label": "512×512", "w": 512, "h": 512},
            {"label": "832×1216", "w": 832, "h": 1216},
            {"label": "1024×1024", "w": 1024, "h": 1024},
            {"label": "1216×832", "w": 1216, "h": 832},
        ],
        "compatible_loras": ["unknown"],
        "secondary_loras": FAMILY_ORDER,
    },
}


# ---------------------------------------------------------------------------
# Helpers: Safetensors Header & Local Companion Files
# ---------------------------------------------------------------------------

MAX_SAFETENSORS_HEADER = 16 * 1024 * 1024  # 16 MB safety cap

_safetensors_cache: dict[tuple[str, float], dict[str, Any]] = {}


def read_safetensors_header(file_path: Path) -> dict[str, Any] | None:
    """Read ONLY the JSON header of a .safetensors file (no tensor weights)."""
    try:
        if not file_path.is_file() or file_path.suffix.lower() != ".safetensors":
            return None
        mtime = file_path.stat().st_mtime
        cache_key = (str(file_path), mtime)
        if cache_key in _safetensors_cache:
            return _safetensors_cache[cache_key]

        with file_path.open("rb") as fh:
            raw_len = fh.read(8)
            if len(raw_len) < 8:
                return None
            header_len = struct.unpack("<Q", raw_len)[0]
            if header_len == 0 or header_len > MAX_SAFETENSORS_HEADER:
                return None
            header_bytes = fh.read(header_len)

        header = json.loads(header_bytes.decode("utf-8"))
        metadata = header.get("__metadata__") if isinstance(header, dict) else {}
        if not isinstance(metadata, dict):
            metadata = {}

        # Keep only a compact sample of tensor keys for architecture detection
        keys = [k for k in header.keys() if k != "__metadata__"] if isinstance(header, dict) else []
        result = {"metadata": metadata, "keys": keys}
        _safetensors_cache[cache_key] = result
        return result
    except Exception:
        return None


def _strip_html(raw: str) -> str:
    if not raw:
        return ""
    text = re.sub(r"<\s*br\s*/?\s*>", "\n", raw, flags=re.IGNORECASE)
    text = re.sub(r"</\s*(p|li|div|h[1-6]|tr)\s*>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _parse_author_text_recommendations(text: str) -> dict[str, Any]:
    """
    Extract recommended generation settings written by model authors in Civitai descriptions / notes.
    Examples matched:
      - "Steps: 25-30", "Sampling steps: 8", "20~28 steps"
      - "CFG Scale: 5-7", "CFG: 1.0", "Guidance: 3.5"
      - "Sampler: DPM++ 2M Karras", "Sampling method: Euler a"
      - "Scheduler: Simple", "Schedule type: Karras"
      - "Clip skip: 2"
      - "Resolution: 832x1216", "1024x1024"
    """
    if not text:
        return {}
    out: dict[str, Any] = {}

    # Steps
    m_steps = re.search(
        r"(?:sampling\s+)?steps?\s*[:=\-]\s*(\d{1,3})(?:\s*(?:-|–|~|to)\s*(\d{1,3}))?",
        text,
        re.IGNORECASE,
    )
    if not m_steps:
        m_steps = re.search(r"\b(\d{1,2})\s*(?:-|–|~|to)\s*(\d{1,3})\s+steps?\b", text, re.IGNORECASE)
    if m_steps:
        a = int(m_steps.group(1))
        b = int(m_steps.group(2)) if m_steps.group(2) else a
        if 1 <= a <= 150 and 1 <= b <= 150:
            lo, hi = min(a, b), max(a, b)
            out["steps"] = round((lo + hi) / 2)
            out["steps_range"] = [lo, hi]

    # Distilled CFG / Flux Guidance
    m_dcfg = re.search(
        r"(?:distilled\s*cfg(?:\s*scale)?|flux\s*guidance|guidance\s*scale)\s*[:=\-]\s*(\d+(?:\.\d+)?)",
        text,
        re.IGNORECASE,
    )
    if m_dcfg:
        val = float(m_dcfg.group(1))
        if 0.5 <= val <= 15.0:
            out["distilled_cfg_scale"] = val

    # CFG Scale
    m_cfg = re.search(
        r"(?<!distilled\s)\bcfg(?:\s*scale)?\s*[:=\-]\s*(\d+(?:\.\d+)?)(?:\s*(?:-|–|~|to)\s*(\d+(?:\.\d+)?))?",
        text,
        re.IGNORECASE,
    )
    if m_cfg:
        a = float(m_cfg.group(1))
        b = float(m_cfg.group(2)) if m_cfg.group(2) else a
        if 1.0 <= a <= 30.0 and 1.0 <= b <= 30.0:
            lo, hi = min(a, b), max(a, b)
            out["cfg_scale"] = round(((lo + hi) / 2) * 2) / 2
            out["cfg_range"] = [lo, hi]

    # Clip Skip
    m_clip = re.search(r"clip\s*skip\s*[:=\-]?\s*(\d)", text, re.IGNORECASE)
    if m_clip:
        val = int(m_clip.group(1))
        if 1 <= val <= 4:
            out["clip_skip"] = val

    # Resolution
    m_res = re.search(r"\b(512|576|640|768|832|896|960|1024|1152|1216|1280|1344|1536)\s*[x×\*]\s*(512|576|640|768|832|896|960|1024|1152|1216|1280|1344|1536)\b", text, re.IGNORECASE)
    if m_res:
        out["width"] = int(m_res.group(1))
        out["height"] = int(m_res.group(2))

    # Known samplers
    sampler_patterns = [
        (r"DPM\+\+\s*2M\s*SDE", "DPM++ 2M SDE"),
        (r"DPM\+\+\s*3M\s*SDE", "DPM++ 3M SDE"),
        (r"DPM\+\+\s*2M", "DPM++ 2M"),
        (r"DPM\+\+\s*SDE", "DPM++ SDE"),
        (r"Euler\s*a(?:ncestral)?\b", "Euler a"),
        (r"\bEuler\b", "Euler"),
        (r"\bDDIM\b", "DDIM"),
        (r"\bUniPC\b", "UniPC"),
        (r"\bLCM\b", "LCM"),
        (r"\bRes\s*Multistep\b", "res_multistep"),
    ]
    for pat, canonical in sampler_patterns:
        if re.search(pat, text, re.IGNORECASE):
            out["sampler_name"] = canonical
            break

    # Known schedulers
    sched_patterns = [
        (r"\bSGM\s*Uniform\b", "SGM Uniform"),
        (r"\bAlign\s*Your\s*Steps\b|\bAYS\b", "Align Your Steps"),
        (r"\bKarras\b", "Karras"),
        (r"\bExponential\b", "Exponential"),
        (r"\bSimple\b", "Simple"),
        (r"\bBeta\b", "Beta"),
        (r"\bNormal\b", "Normal"),
    ]
    for pat, canonical in sched_patterns:
        if re.search(pat, text, re.IGNORECASE):
            out["scheduler"] = canonical
            break

    return out


def _map_base_model_string(raw: str) -> str | None:
    """Map Civitai baseModel or safetensors metadata string to one of our 6 canonical families."""
    if not raw:
        return None
    s = raw.strip().lower()

    if any(tok in s for tok in ("z-image", "zimage", "z image", "z_image", "lumina2", "s3-dit", "z-anime")):
        return "zimage"
    if any(tok in s for tok in ("flux", "kontext", "klein")):
        return "flux"
    if any(tok in s for tok in ("illustrious", "noobai", "noob_ai", "noob-ai", "ilxl")):
        return "illustrious"
    if any(tok in s for tok in ("pony", "pdxl")):
        return "pony"
    if any(tok in s for tok in ("sdxl", "sd_xl", "xl 1.0", "xl1.0", "sd-xl")):
        return "sdxl"
    if any(tok in s for tok in ("sd 1.5", "sd1.5", "sd15", "sd 1.4", "sd1", "v1-5", "stable-diffusion-v1")):
        return "sd"
    return None


def _detect_family_from_tensor_keys(keys: list[str]) -> str | None:
    """Detect architecture directly from safetensors tensor key names (checkpoints & LoRAs)."""
    if not keys:
        return None
    # Sample up to 600 keys for O(1) speed
    sample = keys[:600]
    joined = "\n".join(sample)

    # Z-Image (S3-DiT / Lumina2)
    if any(sig in joined for sig in ("context_refiner", "noise_refiner", "cap_embedder")):
        return "zimage"

    # Flux (checkpoints & Flux LoRAs)
    if any(
        sig in joined
        for sig in (
            "double_blocks.",
            "single_blocks.",
            "guidance_in.",
            "lora_unet_double_blocks",
            "lora_unet_single_blocks",
            "single_transformer_blocks",
            "transformer.transformer_blocks",
        )
    ):
        return "flux"

    # SDXL (checkpoints & LoRAs)
    if any(
        sig in joined
        for sig in (
            "conditioner.embedders.1.",
            "label_emb.",
            "add_embedding.",
            "lora_te2_",
            "down_blocks.2.attentions",
        )
    ):
        return "sdxl"

    # SD 1.5 (checkpoints & LoRAs)
    if any(
        sig in joined
        for sig in (
            "cond_stage_model.",
            "lora_te_",
            "lora_unet_down_blocks",
            "lora_unet_input_blocks",
        )
    ):
        return "sd"

    return None


def _detect_family_from_name_and_path(name: str, path_str: str = "") -> str | None:
    """Heuristic classification from filename & subfolder path (e.g. models/Lora/Pony/...)."""
    hay = f"{path_str} {name}".lower()

    # Check most specific families first!
    if re.search(r"(?:^|[^a-z0-9])(z[-_ ]?image|zimage|z[-_ ]?anime)(?:$|[^a-z0-9])", hay):
        return "zimage"
    if re.search(r"(?:^|[^a-z0-9])(flux\d*|flux[-_.]?(?:1|2|dev|schnell|kontext|klein)|kontext)(?:$|[^a-z0-9])", hay):
        return "flux"
    if re.search(
        r"(?:^|[^a-z0-9])(illustrious|ilxl|noob[-_ ]?ai|wai[-_ ]?(?:nsfw|ani|ill|illustrious)|rouwei|plantmilk|prefect(?:pony|il)|hassaku[-_ ]?xl[-_ ]?illustrious)(?:$|[^a-z0-9])",
        hay,
    ):
        return "illustrious"
    if re.search(
        r"(?:^|[^a-z0-9])(pony|pdxl|autismmix|tponynai|cyberrealistic[-_ ]?pony|everclear[-_ ]?pny)(?:$|[^a-z0-9])",
        hay,
    ):
        return "pony"
    if re.search(
        r"(?:^|[^a-z0-9])(sdxl|sd[-_ ]?xl|xl[-_ ]?(?:base|turbo|lightning|v\d)|juggernaut[-_ ]?xl|realvis[-_ ]?xl|animagine[-_ ]?xl|dreamshaper[-_ ]?xl|copax|epicrealism[-_ ]?xl|proteus|counterfeit[-_ ]?xl)(?:$|[^a-z0-9])",
        hay,
    ) or re.search(r"[a-z0-9]xl(?:$|[^a-z])", hay):
        return "sdxl"
    if re.search(
        r"(?:^|[^a-z0-9])(sd[-_ ]?1\.?5|sd15|v1[-_.]5|dreamshaper[-_ ]?[678]|deliberate|realistic[-_ ]?vision|revanimated|anything[-_ ]?v[345]|abyssorangemix|chilloutmix|epicrealism)(?:$|[^a-z0-9])",
        hay,
    ):
        return "sd"

    return None


def _detect_variant(name: str, family: str, text_blob: str = "") -> str | None:
    """Detect speed/distilled sub-variants (Turbo, Schnell, Lightning, Base, Dev, LCM)."""
    hay = f"{name} {text_blob}".lower()
    if family == "zimage":
        if "turbo" in hay:
            return "turbo"
        if "base" in hay:
            return "base"
        return "turbo"  # Z-Image-Turbo is by far the most common checkpoint
    if family == "flux":
        if "schnell" in hay:
            return "schnell"
        if "kontext" in hay:
            return "kontext"
        if "klein" in hay:
            return "klein"
        if "dev" in hay:
            return "dev"
        return "dev"
    if "lightning" in hay:
        return "lightning"
    if "turbo" in hay or "dmd2" in hay:
        return "turbo"
    if "lcm" in hay:
        return "lcm"
    if "hyper" in hay:
        return "hyper"
    return None


def _apply_variant_adjustments(rec: dict[str, Any], family: str, variant: str | None) -> None:
    """Adjust family baseline parameters for distilled/fast sub-variants."""
    if not variant:
        return
    if family == "zimage":
        if variant == "base":
            rec["steps"] = 28
            rec["steps_range"] = [22, 40]
            rec["cfg_scale"] = 4.0
            rec["cfg_range"] = [3.0, 5.5]
            rec["uses_negative_prompt"] = True
        elif variant == "turbo":
            rec["steps"] = 8
            rec["steps_range"] = [4, 10]
            rec["cfg_scale"] = 1.0
            rec["cfg_range"] = [1.0, 2.0]
            rec["uses_negative_prompt"] = False
    elif family == "flux" and variant == "schnell":
        rec["steps"] = 4
        rec["steps_range"] = [4, 8]
        rec["cfg_scale"] = 1.0
        rec["cfg_range"] = [1.0, 1.0]
        rec["distilled_cfg_scale"] = 3.5
    elif variant in ("lightning", "turbo", "hyper"):
        rec["steps"] = 6 if variant == "lightning" else 8
        rec["steps_range"] = [4, 12]
        rec["cfg_scale"] = 2.0
        rec["cfg_range"] = [1.0, 3.0]
        rec["scheduler"] = "SGM Uniform"
    elif variant == "lcm":
        rec["steps"] = 6
        rec["steps_range"] = [4, 10]
        rec["cfg_scale"] = 1.5
        rec["cfg_range"] = [1.0, 2.5]
        rec["sampler_name"] = "LCM"


def _parse_civitai_info_dict(info: dict[str, Any]) -> dict[str, Any]:
    """Extract family, author notes, trained words, and recommended params from Civitai JSON."""
    if not isinstance(info, dict):
        return {}

    base_model = str(info.get("baseModel") or "")
    family = _map_base_model_string(base_model)
    trained_words = [str(w).strip() for w in (info.get("trainedWords") or []) if str(w).strip()]

    model_meta = info.get("model") if isinstance(info.get("model"), dict) else {}
    author_name = str(model_meta.get("name") or info.get("name") or "").strip()
    model_id = info.get("modelId")
    version_id = info.get("id")
    url = f"https://civitai.com/models/{model_id}?modelVersionId={version_id}" if model_id and version_id else ""

    raw_desc = "\n\n".join(
        p for p in (str(info.get("description") or ""), str(model_meta.get("description") or "")) if p
    )
    clean_desc = _strip_html(raw_desc)
    parsed_params = _parse_author_text_recommendations(clean_desc)

    # Also aggregate metadata from author showcase images (if present)
    images = info.get("images") if isinstance(info.get("images"), list) else []
    img_steps: list[int] = []
    img_cfgs: list[float] = []
    img_samplers: list[str] = []
    img_sizes: list[tuple[int, int]] = []
    img_clips: list[int] = []

    for img in images[:8]:
        if not isinstance(img, dict):
            continue
        meta = img.get("meta")
        if not isinstance(meta, dict):
            continue
        if isinstance(meta.get("steps"), (int, float)) and 1 <= meta["steps"] <= 150:
            img_steps.append(int(meta["steps"]))
        if isinstance(meta.get("cfgScale"), (int, float)) and 1 <= meta["cfgScale"] <= 30:
            img_cfgs.append(float(meta["cfgScale"]))
        if isinstance(meta.get("sampler"), str) and meta["sampler"].strip():
            img_samplers.append(meta["sampler"].strip())
        if isinstance(meta.get("clipSkip"), (int, float)) and 1 <= meta["clipSkip"] <= 4:
            img_clips.append(int(meta["clipSkip"]))
        size_str = str(meta.get("Size") or "")
        ms = re.match(r"^\s*(\d{3,4})\s*x\s*(\d{3,4})\s*$", size_str, re.IGNORECASE)
        if ms:
            img_sizes.append((int(ms.group(1)), int(ms.group(2))))

    if "steps" not in parsed_params and img_steps:
        parsed_params["steps"] = int(round(statistics.median(img_steps)))
    if "cfg_scale" not in parsed_params and img_cfgs:
        parsed_params["cfg_scale"] = round(statistics.median(img_cfgs) * 2) / 2
    if "sampler_name" not in parsed_params and img_samplers:
        parsed_params["sampler_name"] = img_samplers[0]
    if "clip_skip" not in parsed_params and img_clips:
        parsed_params["clip_skip"] = int(round(statistics.median(img_clips)))
    if "width" not in parsed_params and img_sizes:
        parsed_params["width"], parsed_params["height"] = img_sizes[0]

    # Trim notes to concise preview for the UI card
    notes_lines = [ln.strip() for ln in clean_desc.splitlines() if ln.strip()]
    concise_notes = "\n".join(notes_lines[:5])
    if len(concise_notes) > 360:
        concise_notes = concise_notes[:357].rstrip() + "…"

    return {
        "family": family,
        "base_model": base_model,
        "author_name": author_name,
        "url": url,
        "trained_words": trained_words[:12],
        "notes": concise_notes,
        "params": parsed_params,
    }


def _read_local_sidecars(file_path: Path | None) -> dict[str, Any]:
    """Read companion .civitai.info, .json (Forge/A1111), and .txt/.md files next to a model/LoRA."""
    if not file_path:
        return {}
    stem = file_path.with_suffix("")
    result: dict[str, Any] = {}

    # 1. .civitai.info (Civitai Helper / Stability Matrix)
    for civ_path in (Path(f"{stem}.civitai.info"), Path(f"{file_path}.civitai.info")):
        if civ_path.is_file():
            try:
                data = json.loads(civ_path.read_text(encoding="utf-8"))
                result["civitai"] = _parse_civitai_info_dict(data)
                break
            except Exception:
                pass

    # 2. .json (A1111 / Forge Extra Networks metadata)
    json_path = Path(f"{stem}.json")
    if json_path.is_file():
        try:
            data = json.loads(json_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                result["sidecar_json"] = data
        except Exception:
            pass

    # 3. .txt / .md notes
    for ext in (".txt", ".md"):
        note_path = Path(f"{stem}{ext}")
        if note_path.is_file():
            try:
                txt = note_path.read_text(encoding="utf-8", errors="ignore").strip()
                if txt:
                    result["sidecar_text"] = txt[:2000]
                    break
            except Exception:
                pass

    return result


# ---------------------------------------------------------------------------
# Model Intelligence Service (persistent caches + overrides)
# ---------------------------------------------------------------------------

class ModelIntelService:
    def __init__(self, data_dir: Path, forge_dir: str = "") -> None:
        self.data_dir = data_dir
        self.forge_dir = forge_dir
        self.civitai_cache_path = data_dir / "civitai_cache.json"
        self.overrides_path = data_dir / "model_overrides.json"
        self.civitai_cache: dict[str, Any] = self._load_json(self.civitai_cache_path)
        self.overrides: dict[str, Any] = self._load_json(self.overrides_path)

    @staticmethod
    def _load_json(path: Path) -> dict[str, Any]:
        if path.is_file():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
            except Exception:
                pass
        return {}

    def _save_json(self, path: Path, data: dict[str, Any]) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    def save_override(
        self,
        key: str,
        family: str | None = None,
        recommended: dict[str, Any] | None = None,
        notes: str | None = None,
    ) -> dict[str, Any]:
        entry = dict(self.overrides.get(key) or {})
        if family is not None:
            if family == "" or family == "auto":
                entry.pop("family", None)
            elif family in FAMILY_PROFILES:
                entry["family"] = family
        if recommended is not None:
            clean_rec = {k: v for k, v in recommended.items() if v is not None and v != ""}
            if clean_rec:
                entry["recommended"] = clean_rec
            else:
                entry.pop("recommended", None)
        if notes is not None:
            if notes.strip():
                entry["notes"] = notes.strip()
            else:
                entry.pop("notes", None)

        if entry:
            self.overrides[key] = entry
        else:
            self.overrides.pop(key, None)
        self._save_json(self.overrides_path, self.overrides)
        return entry

    def fetch_civitai_by_hash(
        self,
        title: str,
        sha256: str = "",
        filename: str = "",
        mock: bool = False,
    ) -> dict[str, Any]:
        """Look up author card on Civitai by SHA256 hash and cache it locally."""
        clean_hash = (sha256 or "").strip().lower()

        if mock:
            mock_cards = self._mock_civitai_cards()
            card = mock_cards.get(title) or mock_cards.get(clean_hash)
            if not card:
                card = {
                    "baseModel": "SDXL 1.0",
                    "name": title,
                    "description": "Author recommended: Steps: 26, CFG: 6.0, Sampler: DPM++ 2M Karras, 1024x1024.",
                    "trainedWords": [],
                    "images": [],
                }
            parsed = _parse_civitai_info_dict(card)
            cache_key = clean_hash or title
            self.civitai_cache[cache_key] = parsed
            self._save_json(self.civitai_cache_path, self.civitai_cache)
            return parsed

        # Compute SHA256 locally if Forge omitted it and file exists on this PC
        if not clean_hash and filename:
            fp = Path(filename)
            if fp.is_file():
                h = hashlib.sha256()
                with fp.open("rb") as fh:
                    for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                        h.update(chunk)
                clean_hash = h.hexdigest().lower()

        if not clean_hash:
            raise ValueError("У модели отсутствует SHA256-хеш (обновите чекпоинты или проверьте путь к файлу).")

        url = f"https://civitai.com/api/v1/model-versions/by-hash/{clean_hash}"
        req = urllib.request.Request(
            url,
            headers={
                "Accept": "application/json",
                "User-Agent": "FNEO-Studio/1.0",
            },
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=15.0) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise ValueError("Модель с таким хешем не найдена на Civitai.") from exc
            raise ValueError(f"Ошибка Civitai API: HTTP {exc.code}") from exc
        except Exception as exc:
            raise ValueError(f"Не удалось подключиться к Civitai: {exc}") from exc

        parsed = _parse_civitai_info_dict(raw)
        self.civitai_cache[clean_hash] = parsed
        if title:
            self.civitai_cache[title] = parsed
        self._save_json(self.civitai_cache_path, self.civitai_cache)
        return parsed

    @staticmethod
    def _mock_civitai_cards() -> dict[str, dict[str, Any]]:
        return {
            "juggernautXL_ragnarokBy.safetensors [dd08fa32f9]": {
                "modelId": 133005,
                "id": 1759168,
                "baseModel": "SDXL 1.0",
                "name": "Juggernaut XL Ragnarok",
                "description": "<p>Recommended settings by RunDiffusion: Steps: 30-40, CFG Scale: 4-6, Sampler: DPM++ 2M SDE, Scheduler: Karras, Resolution: 832x1216. Avoid heavy quality spam tags.</p>",
                "trainedWords": [],
            },
            "autismMixSDXL_autismMixPony.safetensors [821aa5537f]": {
                "modelId": 288584,
                "id": 324619,
                "baseModel": "Pony",
                "name": "AutismMix SDXL (Pony)",
                "description": "<p>Author recommended: Steps: 25-30, CFG: 6-7, Sampler: Euler a, Clip Skip: 2, 832x1216. Start prompts with score_9, score_8_up, score_7_up.</p>",
                "trainedWords": ["score_9", "score_8_up", "score_7_up"],
            },
            "waiNSFWIllustrious_v160.safetensors [7f8e9d0c1b]": {
                "modelId": 827184,
                "id": 1761560,
                "baseModel": "Illustrious",
                "name": "WAI-NSFW-illustrious-SDXL v16",
                "description": "<p>Recommended: Steps: 24-30, CFG: 5-6, Sampler: Euler a, Clip Skip: 2, Resolution: 832x1216. Positive: masterpiece, best quality, amazing quality.</p>",
                "trainedWords": ["masterpiece", "best quality", "amazing quality"],
            },
            "flux1-dev-fp8.safetensors [a1b2c3d4e5]": {
                "modelId": 618692,
                "id": 691639,
                "baseModel": "Flux.1 D",
                "name": "FLUX.1 [dev] FP8",
                "description": "<p>Recommended: Steps: 20-28, CFG: 1.0, Distilled CFG Scale: 3.5, Sampler: Euler, Scheduler: Simple, 1024x1024. Write natural language prompts.</p>",
                "trainedWords": [],
            },
            "z-image-turbo-fp8.safetensors [99aa11bb22]": {
                "modelId": 2168935,
                "id": 2442439,
                "baseModel": "ZImageTurbo",
                "name": "Z-Image Turbo FP8",
                "description": "<p>Distilled 8-step S3-DiT model. Author recommended: Steps: 8, CFG: 1.0, Sampler: Euler, Scheduler: Simple, 1024x1024. High CFG degrades image quality.</p>",
                "trainedWords": [],
            },
            "z-image-base-fp8.safetensors [88cc22dd33]": {
                "modelId": 2173571,
                "id": 2637423,
                "baseModel": "ZImageBase",
                "name": "Z-Image Base FP8",
                "description": "<p>Non-distilled Z-Image foundation. Author recommended: Steps: 28-35, CFG: 3.5-4.5, Sampler: Euler, Scheduler: Simple, 1024x1024. Supports negative prompts.</p>",
                "trainedWords": [],
            },
            "dreamshaper_8.safetensors [879db523c3]": {
                "modelId": 4384,
                "id": 128713,
                "baseModel": "SD 1.5",
                "name": "DreamShaper 8",
                "description": "<p>Author recommended: Steps: 25-30, CFG: 7, Sampler: DPM++ 2M Karras, Clip Skip: 2, 512x768.</p>",
                "trainedWords": [],
            },
        }

    def enrich_model(self, raw_model: dict[str, Any], mock: bool = False) -> dict[str, Any]:
        """Enrich a Forge Neo checkpoint dict with family, optimal defaults, and author recommendations."""
        title = str(raw_model.get("title") or raw_model.get("model_name") or "")
        model_name = str(raw_model.get("model_name") or title)
        filename = str(raw_model.get("filename") or "")
        sha256 = str(raw_model.get("sha256") or raw_model.get("hash") or "").lower()

        file_path = Path(filename) if filename else None
        sidecars = _read_local_sidecars(file_path) if (file_path and not mock) else {}
        st_header = read_safetensors_header(file_path) if (file_path and not mock) else None

        override = self.overrides.get(title) or self.overrides.get(model_name) or {}
        cached_civ = self.civitai_cache.get(sha256) or self.civitai_cache.get(title) or None
        local_civ = sidecars.get("civitai")
        civ = local_civ or cached_civ

        # In mock mode, also expose built-in local-like metadata for demo models
        if mock and not civ:
            mock_card = self._mock_civitai_cards().get(title)
            if mock_card:
                civ = _parse_civitai_info_dict(mock_card)

        sidecar_json = sidecars.get("sidecar_json") or {}
        sidecar_text = sidecars.get("sidecar_text") or ""

        # --- Determine Family (ordered by reliability) ---
        family: str | None = None
        source = "heuristic"

        if override.get("family") in FAMILY_PROFILES:
            family = override["family"]
            source = "manual"

        if not family and civ and civ.get("family"):
            family = civ["family"]
            source = "civitai_file" if local_civ else "civitai_cache"

        # Check safetensors __metadata__
        st_meta = (st_header or {}).get("metadata") or {}
        if not family and st_meta:
            for meta_key in ("modelspec.architecture", "ss_base_model_version", "ss_sd_model_name", "modelspec.title"):
                found = _map_base_model_string(str(st_meta.get(meta_key) or ""))
                if found:
                    family = found
                    source = "safetensors_meta"
                    break

        # Check A1111/Forge sidecar .json sd version
        if not family and sidecar_json:
            sd_ver = str(sidecar_json.get("sd version") or sidecar_json.get("base_model") or "")
            found = _map_base_model_string(sd_ver)
            if found:
                family = found
                source = "sidecar_json"

        # Check safetensors tensor keys (rock-solid for sd vs sdxl vs flux vs zimage!)
        tensor_family = _detect_family_from_tensor_keys((st_header or {}).get("keys") or []) if st_header else None
        name_family = _detect_family_from_name_and_path(model_name, filename)

        if not family:
            if tensor_family == "sdxl" and name_family in ("pony", "illustrious"):
                # Pony & Illustrious share SDXL tensor layout; refine using name/folder
                family = name_family
                source = "safetensors+name"
            elif tensor_family:
                family = tensor_family
                source = "safetensors_keys"
            elif name_family:
                family = name_family
                source = "name_heuristic"
            else:
                family = "unknown"
                source = "unknown"
        elif family == "sdxl" and name_family in ("pony", "illustrious") and source != "manual":
            # Refine generic SDXL tag from sidecar/safetensors if filename clearly says Pony/Illustrious
            family = name_family

        profile = FAMILY_PROFILES[family]
        rec = dict(profile["recommended"])

        # Detect sub-variant (Turbo, Base, Schnell, Lightning, etc.)
        variant_blob = " ".join(
            [
                str(civ.get("base_model") if civ else ""),
                str(civ.get("author_name") if civ else ""),
                str(st_meta.get("modelspec.title") or ""),
            ]
        )
        variant = _detect_variant(model_name, family, variant_blob)
        _apply_variant_adjustments(rec, family, variant)

        # Merge author recommendations (Civitai -> sidecar text -> sidecar JSON -> manual override)
        has_author_params = False
        author_notes = ""
        trained_words: list[str] = []
        author_url = ""
        author_source = "family_default"

        if st_meta.get("modelspec.resolution"):
            mr = re.match(r"(\d+)\s*x\s*(\d+)", str(st_meta["modelspec.resolution"]))
            if mr:
                rec["width"], rec["height"] = int(mr.group(1)), int(mr.group(2))

        if civ:
            civ_params = civ.get("params") or {}
            if civ_params:
                rec.update(civ_params)
                has_author_params = True
                author_source = "civitai_file" if local_civ else "civitai"
            if civ.get("notes"):
                author_notes = civ["notes"]
            if civ.get("trained_words"):
                trained_words.extend(civ["trained_words"])
            if civ.get("url"):
                author_url = civ["url"]

        if sidecar_text:
            parsed_txt = _parse_author_text_recommendations(sidecar_text)
            if parsed_txt:
                rec.update(parsed_txt)
                has_author_params = True
                author_source = "local_notes"
            if not author_notes:
                author_notes = sidecar_text[:360]

        if sidecar_json:
            if isinstance(sidecar_json.get("recommended"), dict):
                rec.update(sidecar_json["recommended"])
                has_author_params = True
                author_source = "local_json"
            notes_field = str(sidecar_json.get("notes") or sidecar_json.get("description") or "").strip()
            if notes_field:
                parsed_notes = _parse_author_text_recommendations(notes_field)
                if parsed_notes:
                    rec.update(parsed_notes)
                    has_author_params = True
                    author_source = "local_json"
                if not author_notes:
                    author_notes = notes_field[:360]
            act = str(sidecar_json.get("activation text") or "").strip()
            if act:
                trained_words.extend([w.strip() for w in act.split(",") if w.strip()])

        if override.get("recommended"):
            rec.update(override["recommended"])
            has_author_params = True
            author_source = "manual"
        if override.get("notes"):
            author_notes = override["notes"]

        # Deduplicate trained words while preserving order
        seen_w: set[str] = set()
        unique_words: list[str] = []
        for w in trained_words:
            lw = w.lower()
            if lw not in seen_w:
                seen_w.add(lw)
                unique_words.append(w)

        return {
            **raw_model,
            "family": family,
            "family_label": profile["label"],
            "family_short": profile["short"],
            "variant": variant,
            "detection_source": source,
            "recommended": rec,
            "presets": profile["presets"],
            "compatible_loras": profile["compatible_loras"],
            "secondary_loras": profile["secondary_loras"],
            "author": {
                "source": author_source,
                "has_author_params": has_author_params,
                "notes": author_notes,
                "trained_words": unique_words,
                "url": author_url,
            },
        }

    def enrich_lora(self, raw_lora: dict[str, Any], mock: bool = False) -> dict[str, Any]:
        """Enrich a Forge Neo LoRA entry with detected family, trigger words, and preferred weight."""
        name = str(raw_lora.get("name") or "")
        alias = str(raw_lora.get("alias") or name)
        path_str = str(raw_lora.get("path") or "")
        meta = raw_lora.get("metadata") if isinstance(raw_lora.get("metadata"), dict) else {}

        file_path = Path(path_str) if path_str else None
        sidecars = _read_local_sidecars(file_path) if (file_path and not mock) else {}
        local_civ = sidecars.get("civitai")
        sidecar_json = sidecars.get("sidecar_json") or {}
        override = self.overrides.get(f"lora:{name}") or self.overrides.get(f"lora:{alias}") or {}

        family: str | None = None
        source = "heuristic"

        # 1. Manual override
        if override.get("family") in FAMILY_PROFILES:
            family = override["family"]
            source = "manual"

        # 2. Explicit mock family (only in --mock mode)
        if not family and mock and raw_lora.get("_mock_family") in FAMILY_PROFILES:
            family = raw_lora["_mock_family"]
            source = "safetensors_meta"

        # 3. Local .civitai.info
        if not family and local_civ and local_civ.get("family"):
            family = local_civ["family"]
            source = "civitai_file"

        # 4. Forge API LoRA metadata (comes straight from safetensors __metadata__!)
        if not family and meta:
            for mk in ("modelspec.architecture", "ss_base_model_version", "ss_sd_model_name", "ss_network_module"):
                val = str(meta.get(mk) or "")
                found = _map_base_model_string(val)
                if found:
                    family = found
                    source = "lora_metadata"
                    break
            # Check network module hint for Flux / Lumina / Z-Image
            net_mod = str(meta.get("ss_network_module") or "").lower()
            if not family and "flux" in net_mod:
                family = "flux"
                source = "lora_metadata"

        # 5. Sidecar .json sd version
        if not family and sidecar_json:
            found = _map_base_model_string(str(sidecar_json.get("sd version") or ""))
            if found:
                family = found
                source = "sidecar_json"

        # 6. Safetensors tensor keys scan (super accurate for SD vs SDXL vs Flux vs Z-Image!)
        tensor_family = None
        if not family and file_path and not mock:
            st_header = read_safetensors_header(file_path)
            if st_header:
                tensor_family = _detect_family_from_tensor_keys(st_header.get("keys") or [])

        name_family = _detect_family_from_name_and_path(name, path_str)

        if not family:
            if tensor_family == "sdxl" and name_family in ("pony", "illustrious"):
                family = name_family
                source = "safetensors+name"
            elif tensor_family:
                family = tensor_family
                source = "safetensors_keys"
            elif name_family:
                family = name_family
                source = "name_heuristic"
            else:
                family = "unknown"
                source = "unknown"
        elif family == "sdxl" and name_family in ("pony", "illustrious") and source != "manual":
            family = name_family

        # Extract trigger words & preferred weight
        trained_words: list[str] = []
        if mock and isinstance(raw_lora.get("_mock_triggers"), list):
            trained_words.extend(raw_lora["_mock_triggers"])
        if local_civ and local_civ.get("trained_words"):
            trained_words.extend(local_civ["trained_words"])
        if sidecar_json.get("activation text"):
            trained_words.extend([w.strip() for w in str(sidecar_json["activation text"]).split(",") if w.strip()])

        # Extract top trained tags from ss_tag_frequency if no explicit activation text
        if not trained_words and isinstance(meta.get("ss_tag_frequency"), dict):
            tag_counts: dict[str, int] = {}
            for bucket in meta["ss_tag_frequency"].values():
                if isinstance(bucket, dict):
                    for tag, cnt in bucket.items():
                        tag_counts[tag] = tag_counts.get(tag, 0) + int(cnt)
            top_tags = sorted(tag_counts.items(), key=lambda kv: kv[1], reverse=True)[:4]
            trained_words.extend([t.strip() for t, _ in top_tags if t.strip()])

        preferred_weight = 0.8
        if mock and raw_lora.get("_mock_weight") is not None:
            preferred_weight = float(raw_lora["_mock_weight"])
        elif sidecar_json.get("preferred weight"):
            try:
                preferred_weight = float(sidecar_json["preferred weight"])
            except (TypeError, ValueError):
                pass

        profile = FAMILY_PROFILES[family]
        return {
            "name": name,
            "alias": alias,
            "path": path_str,
            "family": family,
            "family_label": profile["label"],
            "family_short": profile["short"],
            "detection_source": source,
            "trained_words": list(dict.fromkeys(trained_words))[:8],
            "preferred_weight": preferred_weight,
        }
