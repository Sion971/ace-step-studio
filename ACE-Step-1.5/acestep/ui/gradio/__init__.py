"""Gradio package: web UI composition for ACE-Step controls and outputs.

``create_gradio_interface`` is imported when asked for: the Studio's routes use modules of this package that need no Gradio
(``i18n``, ``generation_info``...), and importing them must not load it.
"""


def __getattr__(name):
    if name == "create_gradio_interface":
        from acestep.ui.gradio.interfaces import create_gradio_interface

        return create_gradio_interface
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
