"""The engine's JSON routes for the Studio (``/v1/studio/...``), served beside the page or without it."""
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Request
from pydantic import BaseModel

from acestep.studio_api import analysis, dataset, generation, tasks
from acestep.ui.gradio.api.api_routes import verify_api_key

router = APIRouter(dependencies=[Depends(verify_api_key)])


def _handlers(request: Request):
    state = request.app.state
    return getattr(state, "dit_handler", None), getattr(state, "llm_handler", None)


@router.post("/v1/studio/generate")
async def generate(request: Request):
    """Start a generation. Body: the named fields of ``generation.FIELDS``. Answer: ``{"task_id": ...}``."""
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(status_code=422, detail="the body must be a JSON object")
    try:
        return {"task_id": generation.start_generation(*_handlers(request), body)}
    except tasks.RequestError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/v1/studio/tasks/{task_id}")
async def task_status(task_id: str):
    """Where a task stands: running, succeeded (with its result) or failed (with the engine's message)."""
    task = tasks.status(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="unknown task (the engine may have restarted)")
    return task


@router.get("/v1/studio/service")
def service_settings(request: Request):
    """The settings the engine runs with (``service.SETTINGS``)."""
    return request.app.state.studio_service.current()


@router.post("/v1/studio/service")
def reload_service(request: Request, changes: dict = Body(...)):
    """Load the models again with the settings given, the others as they run. Answer: ``{"task_id": ...}``."""
    service = request.app.state.studio_service
    try:
        service.check(changes)
    except tasks.RequestError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"task_id": tasks.start("reload", lambda: service.reload(changes))}


class LoraPath(BaseModel):
    path: str


class LoraScale(BaseModel):
    scale: float


class LoraEnabled(BaseModel):
    enabled: bool


# The LoRA handlers answer in words, a refusal included ("❌ ..."): the Studio reads them (services/lora-engine-status.ts).
# Not behind the engine's lock: the strength can change during a generation, and applies from its next step.
@router.post("/v1/studio/lora/load")
def lora_load(request: Request, body: LoraPath):
    """Load a LoRA or LoKr folder."""
    return {"message": _handlers(request)[0].load_lora(body.path)}


@router.post("/v1/studio/lora/unload")
def lora_unload(request: Request):
    """Back to the model alone."""
    return {"message": _handlers(request)[0].unload_lora()}


@router.post("/v1/studio/lora/scale")
def lora_scale(request: Request, body: LoraScale):
    """The strength of the loaded LoRA, 0 to 1."""
    return {"message": _handlers(request)[0].set_lora_scale(body.scale)}


@router.post("/v1/studio/lora/enabled")
def lora_enabled(request: Request, body: LoraEnabled):
    """The loaded LoRA on or off."""
    return {"message": _handlers(request)[0].set_use_lora(body.enabled)}


class AudioPath(BaseModel):
    path: str


@router.post("/v1/studio/analyze")
def analyze(request: Request, body: AudioPath):
    """Start the analysis of an audio file on this machine. Answer: ``{"task_id": ...}``."""
    try:
        path = analysis.check_path(body.path)
    except tasks.RequestError as e:
        raise HTTPException(status_code=422, detail=str(e))
    dit_handler, llm_handler = _handlers(request)
    return {"task_id": tasks.start("analyze", lambda: analysis.run_analysis(dit_handler, llm_handler, path))}


class DatasetPath(BaseModel):
    path: str


class DatasetSave(BaseModel):
    path: str
    name: str


class DatasetSettings(BaseModel):
    custom_tag: str
    tag_position: str
    all_instrumental: bool
    genre_ratio: int


class DatasetEdit(BaseModel):
    index: int
    caption: str
    genre: str
    prompt_override: str
    lyrics: str
    bpm: Optional[float]
    key_scale: str
    time_signature: str
    language: str
    instrumental: bool


class DatasetLabel(BaseModel):
    skip_metas: bool = False
    format_lyrics: bool = False
    transcribe_lyrics: bool = False
    only_unlabeled: bool = False


class DatasetPreprocess(BaseModel):
    path: str
    output_dir: str
    mode: str


# The training dataset (dataset.StudioDataset). Its handlers answer in words, a refusal included ("❌ ...").
@router.post("/v1/studio/dataset/load")
def dataset_load(request: Request, body: DatasetPath):
    """Load a dataset file: status, table, count, first sample, settings."""
    return request.app.state.studio_dataset.load(body.path)


@router.get("/v1/studio/dataset")
def dataset_current(request: Request):
    """The dataset in hand, its changes not saved included (``count`` 0: none)."""
    return request.app.state.studio_dataset.current()


@router.get("/v1/studio/dataset/samples/{index}")
def dataset_sample(request: Request, index: int):
    """One sample of the dataset in hand."""
    return request.app.state.studio_dataset.sample(index)


@router.post("/v1/studio/dataset/edit")
def dataset_edit(request: Request, body: DatasetEdit):
    """Write the fields of a sample."""
    return request.app.state.studio_dataset.edit(**body.model_dump())


@router.post("/v1/studio/dataset/settings")
def dataset_settings(request: Request, body: DatasetSettings):
    """Apply the trigger tag, its place, the instrumental box and the genre share to the dataset."""
    request.app.state.studio_dataset.settings(**body.model_dump())
    return {"ok": True}


@router.post("/v1/studio/dataset/save")
def dataset_save(request: Request, body: DatasetSave):
    """Write the dataset file."""
    return {"status": request.app.state.studio_dataset.save(body.path, body.name)}


@router.post("/v1/studio/dataset/tensors")
def dataset_tensors(body: DatasetPath):
    """What a folder of preprocessed tensors holds."""
    return {"status": dataset.tensors_info(body.path)}


@router.post("/v1/studio/dataset/label")
def dataset_label(request: Request, body: DatasetLabel):
    """Start labelling the dataset in hand. Answer: ``{"task_id": ...}``."""
    data, handlers, options = request.app.state.studio_dataset, _handlers(request), body.model_dump()
    return {"task_id": tasks.start("label", lambda: data.label(*handlers, **options))}


@router.post("/v1/studio/dataset/preprocess")
def dataset_preprocess(request: Request, body: DatasetPreprocess):
    """Start making the training tensors of a dataset file. Answer: ``{"task_id": ...}``."""
    data, dit_handler = request.app.state.studio_dataset, _handlers(request)[0]
    return {"task_id": tasks.start(
        "preprocess", lambda: {"status": data.preprocess(dit_handler, body.path, body.output_dir, body.mode)})}
