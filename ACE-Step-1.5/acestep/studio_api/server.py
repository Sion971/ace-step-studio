"""The engine's routes on their own, without the Gradio page (``--no-page``, how the Studio starts the engine).

The page was the server: it was built and launched first, then the routes were added to it. Here they are served by a plain
FastAPI application. The page's Python code stays in use: the routes call its handlers.
"""
import sys
import threading
import time

import uvicorn
from fastapi import FastAPI

from acestep.ui.gradio.api.api_routes import setup_api_routes_to_app

START_TIMEOUT_SEC = 30


def create_app(dit_handler, llm_handler, api_key=None, init_params=None) -> FastAPI:
    """The application: the same routes as beside the page."""
    app = FastAPI(title="ACE-Step engine")
    setup_api_routes_to_app(app, dit_handler, llm_handler, api_key=api_key, init_params=init_params)
    return app


def start(app: FastAPI, host: str, port: int) -> uvicorn.Server:
    """Serve ``app`` from a thread; returns once the port answers. Raises OSError when it cannot be opened.

    From a thread, as Gradio does: uvicorn then leaves the signals alone, and stopping the process stops it at once
    instead of waiting for the generation in progress.
    """
    server = uvicorn.Server(uvicorn.Config(app, host=host, port=port, log_level="warning"))
    thread = threading.Thread(target=_run, args=(server,), daemon=True, name="engine-server")
    thread.start()
    deadline = time.monotonic() + START_TIMEOUT_SEC
    while not server.started:
        if not thread.is_alive() or time.monotonic() > deadline:
            raise OSError(f"the engine could not listen on {host}:{port} (is the port already in use?)")
        time.sleep(0.01)
    # The Studio waits for this line, the page's own (pipeline-manager.ts, parseStdout).
    print(f"Running on local URL:  http://{host}:{port}", flush=True)
    return server


def _run(server: uvicorn.Server) -> None:
    try:
        server.run()
    except SystemExit:
        pass  # uvicorn's way out when the port is taken: start() reports it


def stop(server: uvicorn.Server) -> None:
    """Ask the server to stop."""
    server.should_exit = True


def serve(dit_handler, llm_handler, host: str, port: int, api_key=None, init_params=None) -> None:
    """Serve the routes until the process is stopped."""
    server = start(create_app(dit_handler, llm_handler, api_key=api_key, init_params=init_params), host, port)
    try:
        while not server.should_exit:
            time.sleep(1)
    except KeyboardInterrupt:
        print("\nShutting down...")
    else:
        sys.exit(1)  # the server stopped by itself
