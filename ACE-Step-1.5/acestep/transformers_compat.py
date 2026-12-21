"""Names that changed between transformers 4.57 and 5.x, for the code that runs under both."""
import functools
import inspect
from typing import Any, Dict


@functools.lru_cache(maxsize=None)
def _cache_name(model_class: type) -> str:
    try:
        parameters = inspect.signature(model_class.forward).parameters
    except (TypeError, ValueError):
        return "past_key_values"
    return "cache" if "cache" in parameters else "past_key_values"


def cache_kwargs(model: Any, cache: Any) -> Dict[str, Any]:
    """The KV cache as the keyword the model's forward takes.

    transformers 5 renamed `past_key_values` to `cache`: the old name still works there, mapped with a warning
    ("`past_key_values`/`cache_params` are deprecated. Use `cache` instead.", removal announced for 5.40); 4.57 only has
    `past_key_values`. The name is read from the forward's signature, once per class.
    """
    return {_cache_name(type(model)): cache}


def output_cache(outputs: Any) -> Any:
    """The KV cache of a model output: `outputs.cache` under transformers 5 (reading `past_key_values` there logs the same
    deprecation warning), `outputs.past_key_values` under 4.57."""
    try:
        if "cache" in outputs:
            return outputs["cache"]
    except TypeError:
        pass
    return outputs.past_key_values
