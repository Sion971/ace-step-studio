"""
Gradio API Routes Module
Add API endpoints compatible with api_server.py and CustomAceStep to Gradio application
"""
import atexit
import json
import os
import random
import re
import time
from threading import Lock
from typing import Any, Dict, List, Optional
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Depends, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

# Global results directory inside project root
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_RESULTS_DIR = os.path.join(PROJECT_ROOT, "gradio_outputs").replace("\\", "/")
os.makedirs(DEFAULT_RESULTS_DIR, exist_ok=True)

# API Key storage (set via setup_api_routes)
_api_key: Optional[str] = None
_api_key_lock = Lock()


def set_api_key(key: Optional[str]):
    """Set the API key for authentication."""
    global _api_key
    with _api_key_lock:
        _api_key = key


def _get_api_key() -> Optional[str]:
    """Read the current API key under lock."""
    with _api_key_lock:
        return _api_key


def _wrap_response(data: Any, code: int = 200, error: Optional[str] = None) -> Dict[str, Any]:
    """Wrap response data in standard format compatible with CustomAceStep."""
    return {
        "data": data,
        "code": code,
        "error": error,
        "timestamp": int(time.time() * 1000),
        "extra": None,
    }


def verify_token_from_request(body: dict, authorization: Optional[str] = None) -> Optional[str]:
    """
    Verify API key from request body (ai_token) or Authorization header.
    Returns the token if valid, None if no auth required.
    """
    key = _get_api_key()
    if key is None:
        return None  # No auth required

    # Try ai_token from body first
    ai_token = body.get("ai_token") if body else None
    if ai_token:
        if ai_token == key:
            return ai_token
        raise HTTPException(status_code=401, detail="Invalid ai_token")

    # Fallback to Authorization header
    if authorization:
        if authorization.startswith("Bearer "):
            token = authorization[7:]
        else:
            token = authorization
        if token == key:
            return token
        raise HTTPException(status_code=401, detail="Invalid API key")

    # No token provided but auth is required
    raise HTTPException(status_code=401, detail="Missing ai_token or Authorization header")


async def verify_api_key(authorization: Optional[str] = Header(None)):
    """Verify API key from Authorization header (legacy, for non-body endpoints)."""
    key = _get_api_key()
    if key is None:
        return  # No auth required

    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization header")

    # Support "Bearer <key>" format
    if authorization.startswith("Bearer "):
        token = authorization[7:]
    else:
        token = authorization

    if token != key:
        raise HTTPException(status_code=401, detail="Invalid API key")


# Use diskcache to store results
try:
    import diskcache
    _cache_dir = os.path.join(os.path.dirname(__file__), ".cache", "api_results")
    os.makedirs(_cache_dir, exist_ok=True)
    _result_cache = diskcache.Cache(_cache_dir)
    DISKCACHE_AVAILABLE = True
except ImportError:
    _result_cache = {}
    DISKCACHE_AVAILABLE = False

RESULT_EXPIRE_SECONDS = 7 * 24 * 60 * 60  # 7 days expiration
RESULT_KEY_PREFIX = "ace_step_v1.5_"
_result_cache_lock = Lock()  # guards the plain-dict fallback when diskcache is unavailable


def _close_result_cache():
    """Close the diskcache backend so pending writes are flushed on shutdown."""
    if DISKCACHE_AVAILABLE and hasattr(_result_cache, "close"):
        _result_cache.close()


atexit.register(_close_result_cache)

# =============================================================================
# Example Data for Random Sample
# =============================================================================

def _get_project_root() -> str:
    """Get project root directory.

    File path: ACE-Step-1.5/acestep/ui/gradio/api/api_routes.py
    Need to walk up 5 levels to reach the project root (ACE-Step-1.5/).
    """
    return os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))


def _load_all_examples(sample_mode: str = "simple_mode") -> List[Dict[str, Any]]:
    """Load all example JSON files from examples directory"""
    project_root = _get_project_root()
    if sample_mode == "simple_mode":
        examples_dir = os.path.join(project_root, "examples", "simple_mode")
    else:
        examples_dir = os.path.join(project_root, "examples", "text2music")

    if not os.path.isdir(examples_dir):
        return []

    all_examples = []
    for filename in os.listdir(examples_dir):
        if filename.endswith(".json"):
            filepath = os.path.join(examples_dir, filename)
            try:
                with open(filepath, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, list):
                        all_examples.extend(data)
                    elif isinstance(data, dict):
                        all_examples.append(data)
            except Exception:
                pass
    return all_examples


# Pre-load example data
SIMPLE_EXAMPLE_DATA = _load_all_examples("simple_mode")
CUSTOM_EXAMPLE_DATA = _load_all_examples("custom_mode")


def store_result(task_id: str, result: dict, status: str = "succeeded"):
    """Store generation result keyed by *task_id*."""
    data = {
        "result": result,
        "created_at": time.time(),
        "status": status,
    }
    key = f"{RESULT_KEY_PREFIX}{task_id}"
    if DISKCACHE_AVAILABLE:
        _result_cache.set(key, data, expire=RESULT_EXPIRE_SECONDS)
    else:
        with _result_cache_lock:
            _result_cache[key] = data


def get_result(task_id: str) -> Optional[dict]:
    """Retrieve a stored generation result by *task_id*."""
    key = f"{RESULT_KEY_PREFIX}{task_id}"
    if DISKCACHE_AVAILABLE:
        return _result_cache.get(key)
    with _result_cache_lock:
        return _result_cache.get(key)


# The pages allowed to call the engine: those of this computer. Not "null": it is also the origin of an isolated frame, which
# any web site can make.
_LOCAL_PAGE = r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"


async def refuse_other_sites(origin: Optional[str] = Header(None)):
    """403 for a request sent by a page of another site. The CORS rule only hides the answer: a plain POST is sent, and
    would be obeyed. The Studio's server and scripts give no Origin."""
    if origin and not re.fullmatch(_LOCAL_PAGE, origin):
        raise HTTPException(status_code=403, detail="Requests from other sites are refused")


router = APIRouter(dependencies=[Depends(refuse_other_sites)])


@router.get("/health")
async def health_check(request: Request):
    """Health check endpoint with model status"""
    llm_handler = getattr(request.app.state, 'llm_handler', None)
    dit_handler = getattr(request.app.state, 'dit_handler', None)

    # DiT model info
    dit_model = None
    if dit_handler and dit_handler.model is not None:
        _params = getattr(dit_handler, 'last_init_params', None) or {}
        config_path = _params.get('config_path', '')
        dit_model = os.path.basename(config_path.rstrip("/\\")) if config_path else None

    # LM model info
    lm_model = None
    lm_backend = None
    lm_initialized = False
    offload_to_cpu = getattr(dit_handler, 'offload_to_cpu', False)
    if llm_handler:
        lm_initialized = bool(getattr(llm_handler, 'llm_initialized', False))
        lm_model = getattr(llm_handler, 'current_model_name', None) if lm_initialized else None
        lm_backend = getattr(llm_handler, 'llm_backend', None) or 'pt'

    # VRAM optimization flags
    chunked_ffn = int(os.environ.get("ACESTEP_CHUNKED_FFN", "2"))
    pinned_memory = os.environ.get("ACESTEP_PINNED_MEMORY", "0") == "1"

    return _wrap_response({
        "status": "ok",
        "service": "ACE-Step Gradio API",
        "version": "1.0",
        "dit_model": dit_model,
        "lm_model": lm_model,
        "lm_backend": lm_backend,
        "lm_initialized": lm_initialized,
        "offload_to_cpu": offload_to_cpu,
        "chunked_ffn": chunked_ffn,
        "pinned_memory": pinned_memory,
    })


@router.post("/v1/create_sample_from_query")
async def create_sample_from_query(request: Request):
    """Generate full song metadata + lyrics from a natural-language description.

    Our custom endpoint — Express Simple Mode (Magic Wand) calls this to get
    auto-generated lyrics from a description. Upstream's `/format_input` only
    formats user-provided lyrics; if you pass empty lyrics it sets `[Instrumental]`
    instead of generating them. We need the inspiration path that runs the LLM
    on `query` directly to produce lyrics.
    """
    llm_handler = getattr(request.app.state, 'llm_handler', None)
    if not llm_handler or not getattr(llm_handler, 'llm_initialized', False):
        return _wrap_response(None, code=500, error="LLM not initialized")

    body = await request.json()
    query = (body.get("query") or body.get("prompt") or "").strip()
    if not query:
        return _wrap_response(None, code=400, error="query (description) is required")

    instrumental = bool(body.get("instrumental", False))
    vocal_language = body.get("vocal_language") or body.get("vocalLanguage") or None
    temperature = float(body.get("temperature", 0.85))

    try:
        metadata, status = llm_handler.create_sample_from_query(
            query=query,
            instrumental=instrumental,
            vocal_language=vocal_language,
            temperature=temperature,
            use_constrained_decoding=True,
            user_metadata=_chosen_metadata(body.get("param_obj")),
            **_chosen_sampling(body),
        )
        if not metadata:
            return _wrap_response(None, code=500, error=status or "Failed to create sample")
        return _wrap_response({
            "caption": metadata.get("caption", ""),
            "lyrics": metadata.get("lyrics", ""),
            "bpm": metadata.get("bpm", 0),
            "duration": metadata.get("duration", -1),
            "key_scale": metadata.get("keyscale", ""),
            "vocal_language": metadata.get("language", vocal_language or "unknown"),
            "time_signature": metadata.get("timesignature", ""),
            "instrumental": metadata.get("instrumental", instrumental),
        })
    except Exception as e:
        return _wrap_response(None, code=500, error=str(e))


@router.post("/v1/cancel")
async def cancel_generation(request: Request):
    """Stop the generation in progress: a flag on the DiT for the diffusion, ``cancel`` for every other stage."""
    from acestep import cancel

    in_progress = cancel.request()
    dit_handler = getattr(request.app.state, 'dit_handler', None)
    if dit_handler and dit_handler.model is not None:
        dit_handler.model._cancel_generation = True
        return _wrap_response({"cancelled": True, "message": "Cancel flag set. Generation will stop at next step."})
    if in_progress:
        return _wrap_response({"cancelled": True, "message": "Generation will stop at its next stage."})
    return _wrap_response({"cancelled": False, "message": "No active model to cancel."})


@router.get("/v1/models")
async def list_models(request: Request, _: None = Depends(verify_api_key)):
    """List available DiT models"""
    dit_handler = request.app.state.dit_handler

    models = []
    if dit_handler and dit_handler.model is not None:
        # Get current loaded model name
        _params = getattr(dit_handler, 'last_init_params', None) or {}
        config_path = _params.get('config_path', '')
        model_name = os.path.basename(config_path.rstrip("/\\")) if config_path else "unknown"
        models.append({
            "name": model_name,
            "is_default": True,
        })

    return _wrap_response({
        "models": models,
        "default_model": models[0]["name"] if models else None,
    })


@router.get("/v1/audio")
async def get_audio(path: str, _: None = Depends(verify_api_key)):
    """Download audio file"""
    # Security: Validate path is within allowed directory to prevent path traversal
    resolved_path = os.path.realpath(path)
    allowed_dir = os.path.realpath(DEFAULT_RESULTS_DIR)
    if not resolved_path.startswith(allowed_dir + os.sep) and resolved_path != allowed_dir:
        raise HTTPException(status_code=403, detail="Access denied: path outside allowed directory")
    if not os.path.exists(resolved_path):
        raise HTTPException(status_code=404, detail="Audio file not found")

    ext = os.path.splitext(resolved_path)[1].lower()
    media_types = {
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".flac": "audio/flac",
        ".ogg": "audio/ogg",
    }
    media_type = media_types.get(ext, "audio/mpeg")

    return FileResponse(resolved_path, media_type=media_type)


@router.post("/create_random_sample")
async def create_random_sample(request: Request, authorization: Optional[str] = Header(None)):
    """Get random sample parameters from pre-loaded example data"""
    content_type = (request.headers.get("content-type") or "").lower()

    if "json" in content_type:
        body = await request.json()
    else:
        form = await request.form()
        body = {k: v for k, v in form.items()}

    verify_token_from_request(body, authorization)
    sample_type = body.get("sample_type", "simple_mode") or "simple_mode"

    if sample_type == "simple_mode":
        example_data = SIMPLE_EXAMPLE_DATA
    else:
        example_data = CUSTOM_EXAMPLE_DATA

    if not example_data:
        return _wrap_response(None, code=500, error="No example data available")

    random_example = random.choice(example_data)
    return _wrap_response(random_example)


@router.post("/query_result")
async def query_result(request: Request, authorization: Optional[str] = Header(None)):
    """Batch query task results"""
    content_type = (request.headers.get("content-type") or "").lower()

    if "json" in content_type:
        body = await request.json()
    else:
        form = await request.form()
        body = {k: v for k, v in form.items()}

    verify_token_from_request(body, authorization)
    task_ids = body.get("task_id_list", [])

    if isinstance(task_ids, str):
        try:
            task_ids = json.loads(task_ids)
        except Exception:
            task_ids = []

    results = []
    for task_id in task_ids:
        data = get_result(task_id)
        if data and data.get("status") == "succeeded":
            results.append({
                "task_id": task_id,
                "status": 1,
                "result": json.dumps(data["result"], ensure_ascii=False)
            })
        else:
            results.append({
                "task_id": task_id,
                "status": 0,
                "result": "[]"
            })

    return _wrap_response(results)


def _chosen_metadata(given: Any) -> Optional[Dict[str, Any]]:
    """The settings of ``param_obj`` (an object, or its JSON) that hold the language model; None when all are on auto."""
    if isinstance(given, str):
        try:
            given = json.loads(given)
        except ValueError:
            return None
    if not isinstance(given, dict):
        return None
    chosen: Dict[str, Any] = {}
    for name in ("bpm", "duration"):
        try:
            number = int(float(given.get(name) or 0))
        except (TypeError, ValueError, OverflowError):
            continue
        if number > 0:
            chosen[name] = number
    # "3/4" and "6/8" are written 3 and 6 for the language model.
    beats = str(given.get("time_signature") or "").split("/")[0].strip()
    texts = {
        "keyscale": given.get("key") or given.get("key_scale"),
        "timesignature": beats if beats.isdigit() else "",
        "language": given.get("language"),
    }
    chosen.update({name: str(text) for name, text in texts.items() if text and text not in ("unknown", "N/A")})
    return chosen or None


def _chosen_sampling(body: Dict[str, Any]) -> Dict[str, Any]:
    """Top-K and Top-P of the request; None (off) when left out, 0 or unreadable."""
    chosen: Dict[str, Any] = {"top_k": None, "top_p": None}
    for name, kind in (("top_k", int), ("top_p", float)):
        try:
            chosen[name] = kind(body.get(name) or 0) or None
        except (TypeError, ValueError, OverflowError):
            pass
    return chosen


@router.post("/format_input")
async def format_input(request: Request, authorization: Optional[str] = Header(None)):
    """Format and enhance lyrics/caption via LLM"""
    llm_handler = request.app.state.llm_handler

    if not llm_handler or not llm_handler.llm_initialized:
        return _wrap_response(None, code=500, error="LLM not initialized")

    content_type = (request.headers.get("content-type") or "").lower()
    if "json" in content_type:
        body = await request.json()
    else:
        form = await request.form()
        body = {k: v for k, v in form.items()}

    verify_token_from_request(body, authorization)

    caption = body.get("prompt", "") or ""
    lyrics = body.get("lyrics", "") or ""
    temperature = float(body.get("temperature", 0.85))

    from acestep.inference import format_sample

    try:
        result = format_sample(
            llm_handler=llm_handler,
            caption=caption,
            lyrics=lyrics,
            user_metadata=_chosen_metadata(body.get("param_obj")),
            temperature=temperature,
            use_constrained_decoding=True,
            **_chosen_sampling(body),
        )

        if not result.success:
            return _wrap_response(None, code=500, error=result.status_message)

        return _wrap_response({
            "caption": result.caption or caption,
            "lyrics": result.lyrics or lyrics,
            "bpm": result.bpm,
            "key_scale": result.keyscale,
            "time_signature": result.timesignature,
            "duration": result.duration,
            "vocal_language": result.language or "unknown",
        })
    except Exception as e:
        return _wrap_response(None, code=500, error=str(e))


@router.post("/v1/init")
async def init_model(request: Request):
    """Initialize or switch DiT/LM models on demand (hot-swap)."""
    import os
    from acestep.gpu_config import get_global_gpu_config

    dit_handler = request.app.state.dit_handler
    llm_handler = request.app.state.llm_handler
    if not dit_handler:
        raise HTTPException(status_code=500, detail="DiT handler not initialized")

    body = await request.json()
    model = body.get("model")
    init_llm = body.get("init_llm", False)
    lm_model_path = body.get("lm_model_path")
    lm_backend = body.get("lm_backend", "pt")
    if not model:
        raise HTTPException(status_code=400, detail="model is required")

    current_file = os.path.abspath(__file__)
    project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(current_file)))))
    checkpoints_dir = os.path.join(project_root, "checkpoints")
    gpu_cfg = get_global_gpu_config()
    current_dit = getattr(request.app.state, '_active_dit_model', None)

    try:
        # 1. Always unload LM first (frees nano-vllm KV cache via exit())
        if llm_handler:
            llm_handler.unload()

        # Free GPU memory after unload
        import gc
        import torch
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

        # 2. Reload DiT only if model changed
        # Normalize names: "marcorez8/acestep-v15-xl-turbo-bf16" and
        # "acestep-v15-xl-turbo-bf16" should be treated as the same model.
        def _dit_basename(name):
            return os.path.basename(str(name or "").rstrip("/\\"))
        if _dit_basename(current_dit) != _dit_basename(model):
            is_fp32_xl = "xl" in model and "bf16" not in model
            is_xl = "xl" in model.lower()

            # Always enable CPU offload on switch-model — matches pipeline-manager.
            offload_to_cpu = True
            # XL models on ≤24GB: offload DiT to CPU between generations.
            offload_dit_to_cpu = True if (is_xl and gpu_cfg.gpu_memory_gb <= 24) else gpu_cfg.offload_dit_to_cpu_default

            # Quantize all XL models on ≤24GB — BF16 XL (9GB) is too large
            # for covers with LM loaded. INT8 (~5GB) fits comfortably.
            needs_quant = is_fp32_xl or (is_xl and gpu_cfg.gpu_memory_gb <= 24)
            quantization = "int8_weight_only" if (gpu_cfg.quantization_default or needs_quant) else None

            status, ok = dit_handler.initialize_service(
                project_root=project_root,
                config_path=model,
                device="auto",
                use_flash_attention=dit_handler.is_flash_attention_available("auto"),
                offload_to_cpu=offload_to_cpu,
                offload_dit_to_cpu=offload_dit_to_cpu,
                quantization=quantization,
            )
            if not ok:
                return _wrap_response(None, code=500, error=f"DiT init failed: {status}")
            request.app.state._active_dit_model = model

        # 3. Load new LM (pass offload_to_cpu from DiT handler state)
        lm_status = ""
        dit_offload = getattr(dit_handler, "offload_to_cpu", True)
        if init_llm and llm_handler and lm_model_path:
            lm_status, _ = llm_handler.initialize(
                checkpoint_dir=checkpoints_dir,
                lm_model_path=os.path.join(checkpoints_dir, lm_model_path),
                backend=lm_backend,
                offload_to_cpu=dit_offload,
            )

        return _wrap_response({
            "message": "Model initialization completed",
            "loaded_model": model,
            "loaded_lm_model": lm_model_path if init_llm else None,
            "lm_status": lm_status,
        })
    except Exception as exc:
        return _wrap_response(None, code=500, error=f"Model initialization failed: {str(exc)}")



@router.post("/release_task")
async def release_task(request: Request, authorization: Optional[str] = Header(None)):
    """Create music generation task"""
    dit_handler = request.app.state.dit_handler
    llm_handler = request.app.state.llm_handler

    if not dit_handler or dit_handler.model is None:
        raise HTTPException(status_code=500, detail="DiT model not initialized")

    content_type = (request.headers.get("content-type") or "").lower()
    if "json" in content_type:
        body = await request.json()
    else:
        form = await request.form()
        body = {k: v for k, v in form.items()}

    verify_token_from_request(body, authorization)
    task_id = str(uuid4())

    from acestep.inference import generate_music, GenerationParams, GenerationConfig, create_sample, format_sample

    # Parse param_obj if provided
    param_obj = body.get("param_obj", {})
    if isinstance(param_obj, str):
        try:
            param_obj = json.loads(param_obj)
        except Exception:
            param_obj = {}

    # Helper to get param with aliases
    def get_param(key, *aliases, default=None):
        for k in [key] + list(aliases):
            if k in body and body[k] is not None:
                return body[k]
            if k in param_obj and param_obj[k] is not None:
                return param_obj[k]
        return default

    def to_bool(val, default=False):
        if val is None:
            return default
        if isinstance(val, bool):
            return val
        if isinstance(val, str):
            return val.lower() in ("true", "1", "yes")
        return bool(val)

    try:
        # Get sample_mode and sample_query parameters
        sample_mode = to_bool(get_param("sample_mode", "sampleMode"), False)
        sample_query = get_param("sample_query", "sampleQuery", "description", "desc", default="") or ""
        use_format = to_bool(get_param("use_format", "useFormat"), False)
        has_sample_query = bool(sample_query and sample_query.strip())

        # Get base parameters
        caption = get_param("prompt", "caption", default="") or ""
        lyrics = get_param("lyrics", default="") or ""
        vocal_language = get_param("vocal_language", "language", default="en") or "en"
        lm_temperature = float(get_param("lm_temperature", "temperature", default=0.85) or 0.85)

        # Process sample_mode: use LLM to auto-generate caption/lyrics/metas
        if sample_mode or has_sample_query:
            if not llm_handler or not llm_handler.llm_initialized:
                raise HTTPException(status_code=500, detail="sample_mode requires LLM to be initialized")

            query = sample_query if has_sample_query else "NO USER INPUT"
            sample_result = create_sample(
                llm_handler=llm_handler,
                query=query,
                vocal_language=vocal_language if vocal_language not in ("en", "unknown", "") else None,
                temperature=lm_temperature,
            )

            if not sample_result.success:
                raise HTTPException(status_code=500, detail=sample_result.error or sample_result.status_message)

            # Use generated values
            caption = sample_result.caption or caption
            lyrics = sample_result.lyrics or lyrics
            # Override metas from sample result if available
            sample_bpm = sample_result.bpm
            sample_duration = sample_result.duration
            sample_keyscale = sample_result.keyscale
            sample_timesignature = sample_result.timesignature
            sample_language = sample_result.language or vocal_language
        else:
            sample_bpm = None
            sample_duration = None
            sample_keyscale = None
            sample_timesignature = None
            sample_language = vocal_language

        # Process use_format: enhance caption/lyrics via LLM
        if use_format and not sample_mode and not has_sample_query:
            if llm_handler and llm_handler.llm_initialized:
                format_result = format_sample(
                    llm_handler=llm_handler,
                    caption=caption,
                    lyrics=lyrics,
                    temperature=lm_temperature,
                )
                if format_result.success:
                    caption = format_result.caption or caption
                    lyrics = format_result.lyrics or lyrics
                    if format_result.bpm:
                        sample_bpm = format_result.bpm
                    if format_result.duration:
                        sample_duration = format_result.duration
                    if format_result.keyscale:
                        sample_keyscale = format_result.keyscale
                    if format_result.timesignature:
                        sample_timesignature = format_result.timesignature
                    if format_result.language:
                        sample_language = format_result.language

        # Build generation params with alias support
        params = GenerationParams(
            task_type=get_param("task_type", default="text2music"),
            caption=caption,
            lyrics=lyrics,
            bpm=sample_bpm or get_param("bpm"),
            keyscale=sample_keyscale or get_param("key_scale", "keyscale", "key", default=""),
            timesignature=sample_timesignature or get_param("time_signature", "timesignature", default=""),
            duration=sample_duration or get_param("audio_duration", "duration", default=-1),
            vocal_language=sample_language,
            inference_steps=get_param("inference_steps", default=8),
            guidance_scale=float(get_param("guidance_scale", default=7.0) or 7.0),
            seed=int(get_param("seed", default=-1) or -1),
            thinking=to_bool(get_param("thinking"), False),
            lm_temperature=lm_temperature,
            lm_cfg_scale=float(get_param("lm_cfg_scale", default=2.0) or 2.0),
            lm_negative_prompt=get_param("lm_negative_prompt", default="NO USER INPUT") or "NO USER INPUT",
            repaint_latent_crossfade_frames=int(
                get_param("repaint_latent_crossfade_frames", default=10) or 10,
            ),
            repaint_wav_crossfade_sec=float(
                get_param("repaint_wav_crossfade_sec", default=0.0) or 0.0,
            ),
            repaint_mode=get_param("repaint_mode", default="balanced") or "balanced",
            repaint_strength=float(
                get_param("repaint_strength", default=0.5) or 0.5,
            ),
        )

        # Resolve seed(s) into List[int] for GenerationConfig.seeds
        use_random_seed = get_param("use_random_seed", default=True)
        resolved_seeds = None
        if not use_random_seed:
            raw_seed = get_param("seed", default=-1)
            if isinstance(raw_seed, str) and raw_seed.strip():
                resolved_seeds = []
                for s in raw_seed.split(","):
                    s = s.strip()
                    if s and s != "-1":
                        try:
                            resolved_seeds.append(int(float(s)))
                        except (ValueError, TypeError):
                            pass
                if not resolved_seeds:
                    resolved_seeds = None
            elif isinstance(raw_seed, (int, float)) and int(raw_seed) >= 0:
                resolved_seeds = [int(raw_seed)]

        config = GenerationConfig(
            batch_size=get_param("batch_size", default=2),
            use_random_seed=use_random_seed,
            seeds=resolved_seeds,
            audio_format=get_param("audio_format", default="flac"),
            mp3_bitrate=get_param("mp3_bitrate", default="128k"),
            mp3_sample_rate=get_param("mp3_sample_rate", default=48000),
        )

        # Get output directory
        save_dir = os.path.join(DEFAULT_RESULTS_DIR, f"api_{int(time.time())}").replace("\\", "/")
        os.makedirs(save_dir, exist_ok=True)

        # Call generation function
        result = generate_music(
            dit_handler=dit_handler,
            llm_handler=llm_handler if llm_handler and llm_handler.llm_initialized else None,
            params=params,
            config=config,
            save_dir=save_dir,
        )

        if not result.success:
            raise HTTPException(status_code=500, detail=result.error or result.status_message)

        # Build result data with download URLs and per-audio metadata.
        # Each audio in result.audios carries a "params" dict from GenerationParams
        # which includes the actual seed used, caption, bpm, keyscale, etc.
        from urllib.parse import urlencode
        result_data = []
        for audio in result.audios:
            audio_path = audio.get("path", "")
            if not audio_path:
                continue
            audio_params = audio.get("params", {})

            # Prefer CoT-derived metadata (model's actual decision) over input hints
            item = {
                "file": audio_path,
                "url": f"/v1/audio?{urlencode({'path': audio_path})}",
                "status": 1,
                "create_time": int(time.time()),
                # Per-audio generation metadata
                "seed": audio_params.get("seed"),
                "caption": audio_params.get("cot_caption") or audio_params.get("caption", ""),
                "lyrics": audio_params.get("cot_lyrics") or audio_params.get("lyrics", ""),
                "bpm": (audio_params.get("cot_bpm") if audio_params.get("cot_bpm") and audio_params.get("cot_bpm") > 0 else None) or (audio_params.get("bpm") if audio_params.get("bpm") and audio_params.get("bpm") > 0 else None),
                "duration": (audio_params.get("cot_duration") if audio_params.get("cot_duration") and audio_params.get("cot_duration") > 0 else None) or (audio_params.get("duration") if audio_params.get("duration") and audio_params.get("duration") > 0 else None),
                "keyscale": audio_params.get("cot_keyscale") or audio_params.get("keyscale", ""),
                "timesignature": audio_params.get("cot_timesignature") or audio_params.get("timesignature", ""),
                "vocal_language": audio_params.get("cot_vocal_language") or audio_params.get("vocal_language", ""),
            }
            result_data.append(item)

        # Store result
        store_result(task_id, result_data)

        return _wrap_response({"task_id": task_id, "status": "succeeded"})

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# Origins that are expected to call the API:
#  - http://localhost:*        → local dev servers / Gradio UI
#  - http://127.0.0.1:*        → same, numeric form
_CORS_KWARGS = dict(
    allow_origins=["http://localhost", "http://127.0.0.1"],
    allow_origin_regex=_LOCAL_PAGE,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


def _add_cors_middleware(app):
    """Add CORS middleware so browser-based local frontends can call the API."""
    app.add_middleware(CORSMiddleware, **_CORS_KWARGS)


def _add_cors_middleware_post_launch(app):
    """Wrap an already-started app's middleware stack with CORS.

    ``add_middleware`` raises after Starlette has started, so we patch the
    compiled middleware stack directly instead.
    """
    from starlette.middleware.cors import CORSMiddleware as _CORSImpl

    if app.middleware_stack is not None:
        app.middleware_stack = _CORSImpl(app=app.middleware_stack, **_CORS_KWARGS)
    else:
        # App hasn't built its stack yet – safe to use the normal path
        _add_cors_middleware(app)


def setup_api_routes_to_app(app, dit_handler, llm_handler, api_key: Optional[str] = None, init_params=None, for_pages=True):
    """
    Mount API routes to a FastAPI application not started yet (acestep/studio_api/server.py, or gr.mount_gradio_app)

    Args:
        app: FastAPI application instance
        dit_handler: DiT handler
        llm_handler: LLM handler
        api_key: Optional API key for authentication
        init_params: What the engine was launched with (the settings the Studio's first reload starts from)
        for_pages: Let the pages of this computer call the routes (CORS); the Studio calls them from its server
    """
    set_api_key(api_key)
    if for_pages:
        _add_cors_middleware(app)
    _mount_routes(app, dit_handler, llm_handler, init_params, (init_params or {}).get("config_path"))


def _mount_routes(app, dit_handler, llm_handler, init_params, active_dit_model):
    """The routes and what they read, on the page's application or on a plain one."""
    app.state.dit_handler = dit_handler
    app.state.llm_handler = llm_handler
    # Track initial DiT model for hot-swap skip logic
    app.state._active_dit_model = active_dit_model or "acestep-v15-xl-turbo"
    app.include_router(router)
    # Read now, like the page's form: the models on the disk may change later.
    _include_studio_routes(app, dit_handler, llm_handler, init_params).current()


def _include_studio_routes(app, dit_handler, llm_handler, init_params=None):
    """The Studio's JSON routes (acestep/studio_api), on the same server; returns the service they reload the models with."""
    from acestep.studio_api.routes import router as studio_router
    from acestep.studio_api.dataset import StudioDataset
    from acestep.studio_api.service import EngineService

    app.state.studio_service = EngineService(dit_handler, llm_handler, init_params)
    app.state.studio_dataset = StudioDataset()
    app.include_router(studio_router)
    return app.state.studio_service


def setup_api_routes(demo, dit_handler, llm_handler, api_key: Optional[str] = None, init_params=None):
    """
    Mount API routes to Gradio application

    Args:
        demo: Gradio Blocks instance
        dit_handler: DiT handler
        llm_handler: LLM handler
        api_key: Optional API key for authentication
        init_params: What the engine was launched with (the settings the Studio's first reload starts from)
    """
    import os
    set_api_key(api_key)
    app = demo.app
    _add_cors_middleware_post_launch(app)
    _mount_routes(app, dit_handler, llm_handler, init_params, os.environ.get("ACESTEP_CONFIG_PATH"))

