"""The engine's JSON routes for the Studio (``/v1/studio/...``), served beside the page or without it."""
from fastapi import APIRouter, Depends, HTTPException, Request

from acestep.studio_api import generation
from acestep.ui.gradio.api.api_routes import verify_api_key

router = APIRouter()


@router.post("/v1/studio/generate")
async def generate(request: Request, _: None = Depends(verify_api_key)):
    """Start a generation. Body: the named fields of ``generation.FIELDS``. Answer: ``{"task_id": ...}``."""
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(status_code=422, detail="the body must be a JSON object")
    state = request.app.state
    try:
        task_id = generation.start_generation(getattr(state, "dit_handler", None), getattr(state, "llm_handler", None),
                                              body)
    except generation.RequestError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"task_id": task_id}


@router.get("/v1/studio/generate/{task_id}")
async def generate_status(task_id: str, _: None = Depends(verify_api_key)):
    """Where a generation stands: running, succeeded (with its files, details, status, seed and lyric timing) or failed."""
    task = generation.task_status(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="unknown task (the engine may have restarted)")
    return task
