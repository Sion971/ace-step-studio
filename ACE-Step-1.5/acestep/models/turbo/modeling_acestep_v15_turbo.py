"""ACE-Step v1.5 Turbo (2B): the shared DiT code (turbo sampler, 2B size).

Kept as its own module because checkpoints name it in their config's auto_map and the engine copies this folder's files
into the checkpoint folder; the model code itself is in ``acestep/models/common/modeling_acestep_v15.py``.
"""
from acestep.models.common.modeling_acestep_v15 import *  # noqa: F401,F403  (the names older code imports from here)
from acestep.models.common.modeling_acestep_v15 import AceStepTurboGenerationModel as _Sampler


class AceStepConditionGenerationModel(_Sampler):
    """ACE-Step v1.5 Turbo (2B)."""
