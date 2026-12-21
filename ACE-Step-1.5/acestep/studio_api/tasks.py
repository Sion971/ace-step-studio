"""Work that outlasts an HTTP request (a song, a model to load, an analysis): the Studio starts it, then asks for it."""
import threading
import uuid
from typing import Any, Callable, Dict, Optional

# One heavy job on the card at a time: a model loaded or an audio analysed during a generation would take its memory.
engine_lock = threading.Lock()

_tasks: Dict[str, Dict[str, Any]] = {}
_tasks_lock = threading.Lock()
_KEEP_FINISHED = 20


class RequestError(ValueError):
    """The request does not match what the engine takes."""


def start(name: str, work: Callable[[], Any]) -> str:
    """Run ``work`` in the background; returns the id to ask for its outcome with."""
    task_id = uuid.uuid4().hex
    with _tasks_lock:
        _tasks[task_id] = {"status": "running"}

    def run():
        try:
            outcome = {"status": "succeeded", "result": work()}
        except Exception as e:  # noqa: BLE001 - every failure goes back to the Studio as the task's error
            outcome = {"status": "failed", "error": str(e) or type(e).__name__}
        with _tasks_lock:
            _tasks[task_id] = outcome
            finished = [k for k, v in _tasks.items() if v["status"] != "running"]
            for old in finished[:-_KEEP_FINISHED]:
                del _tasks[old]

    threading.Thread(target=run, name=f"studio-{name}-{task_id[:8]}", daemon=True).start()
    return task_id


def status(task_id: str) -> Optional[Dict[str, Any]]:
    """``{"status": "running"}``, ``{"status": "succeeded", "result": ...}`` or ``{"status": "failed", "error": ...}``."""
    with _tasks_lock:
        task = _tasks.get(task_id)
        return dict(task) if task is not None else None
