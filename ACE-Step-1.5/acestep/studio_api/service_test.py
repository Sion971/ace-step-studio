"""The Studio's model reload: only what changes is sent, the rest is what the engine runs with."""
import itertools
import time
import unittest
from unittest import mock

from acestep import gc_utils
from acestep.gpu_config import get_gpu_config_for_tier, get_global_gpu_config, set_global_gpu_config
from acestep.studio_api import service, tasks

MODELS = ["acestep-v15-turbo", "acestep-v15-xl-merge-sft-turbo", "acestep-v15-xl-turbo", "acestep-v15-xl-turbo-bf16"]
LMS = ["acestep-5Hz-lm-0.6B", "acestep-5Hz-lm-1.7B"]


class FakeDit:
    """What the page's form and the reload read of the DiT handler."""

    def __init__(self, flash=True):
        self.model, self.flash, self.calls, self.status = object(), flash, [], "✅ Model initialized successfully"

    def get_available_checkpoints(self):
        return ["/ckpt"]

    def get_available_acestep_v15_models(self):
        return list(MODELS)

    def is_flash_attention_available(self, device=None):
        return self.flash

    def is_turbo_model(self):
        return True

    def initialize_service(self, project_root, config_path, device, **kw):
        self.calls.append(dict(kw, config_path=config_path, device=device))
        failed = not self.status.startswith("✅")
        self.model = None if failed else object()
        return self.status, not failed


class FakeLm:
    def __init__(self):
        self.llm_initialized, self.llm_backend, self.calls, self.status = True, "pt", [], "✅ 5Hz LM initialized"

    def get_available_5hz_lm_models(self):
        return list(LMS)

    def initialize(self, **kw):
        self.calls.append(kw)
        return self.status, self.status.startswith("✅")


def launch_params(**kw):
    """What acestep_v15_pipeline hands the page when the Studio starts the engine (pipeline-manager.ts)."""
    return dict({
        "pre_initialized": True, "service_mode": False, "checkpoint": None, "config_path": "acestep-v15-xl-turbo-bf16",
        "device": "auto", "init_llm": True, "lm_model_path": LMS[0], "backend": "pt", "use_flash_attention": True,
        "offload_to_cpu": True, "offload_dit_to_cpu": True, "quantization": "int8_weight_only", "language": "en",
        "gpu_config": get_gpu_config_for_tier("tier3"), "default_batch_size": None,
    }, **kw)


class KeepsGpuConfig(unittest.TestCase):
    def setUp(self):
        before = get_global_gpu_config()
        self.addCleanup(set_global_gpu_config, before)
        set_global_gpu_config(get_gpu_config_for_tier("tier3"))


class StartupSettingsTests(KeepsGpuConfig):
    def test_they_are_the_values_of_the_page_form(self):
        """The page's own form, built with the same launch parameters, holds the same values."""
        import gradio as gr

        from acestep.ui.gradio.interfaces.generation_defaults import compute_init_defaults
        from acestep.ui.gradio.interfaces.generation_service_config import create_service_config_content

        component = {
            "config_path": "config_path", "device": "device", "init_llm": "init_llm_checkbox",
            "lm_model_path": "lm_model_path", "backend": "backend_dropdown",
            "use_flash_attention": "use_flash_attention_checkbox", "offload_to_cpu": "offload_to_cpu_checkbox",
            "offload_dit_to_cpu": "offload_dit_to_cpu_checkbox", "compile_model": "compile_model_checkbox",
            "quantization": "quantization_checkbox", "mlx_dit": "mlx_dit_checkbox", "vae_checkpoint": "vae_checkpoint",
        }
        self.assertEqual(set(component), set(service.SETTINGS))
        launches = [launch_params(gpu_config=get_gpu_config_for_tier(tier), **kw) for tier, kw in itertools.product(
            ("tier1", "tier3", "unlimited"),
            ({}, {"quantization": None}, {"init_llm": False, "lm_model_path": None}, {"lm_model_path": LMS[1]},
             {"offload_to_cpu": False, "use_flash_attention": False}, {"device": "cpu"}))]
        launches += [None, {"gpu_config": get_gpu_config_for_tier("tier3"), "language": "en"}]
        cases = [(True, "", params) for params in launches]
        cases += [(flash, vae, params) for flash, vae in ((False, "scragvae"), (True, "nope")) for params in launches[-3:]]
        for flash, env_vae, params in cases:
            with mock.patch.dict("os.environ", {"ACESTEP_VAE_CHECKPOINT": env_vae}):
                dit, llm = FakeDit(flash), FakeLm()
                with gr.Blocks():
                    form = create_service_config_content(dit, llm, compute_init_defaults(params, "en"), params)
                ours = service.startup_settings(dit, llm, params)
            for name, key in component.items():
                theirs = form[key].value
                if isinstance(form[key], gr.Checkbox):
                    theirs = bool(theirs)
                self.assertEqual(ours[name], theirs, f"{name} with {params}, vae {env_vae!r}")

    def test_the_model_running_counts_even_when_the_page_does_not_list_it(self):
        # DEFAULT_MODEL may be written "marcorez8/acestep-v15-xl-turbo-bf16": the page, which lists folder names, showed
        # another model, and a reload that did not name one would have loaded it.
        params = launch_params(config_path="marcorez8/acestep-v15-xl-turbo-bf16", lm_model_path="acestep-5Hz-lm-mine")
        ours = service.startup_settings(FakeDit(), FakeLm(), params)
        self.assertEqual(ours["config_path"], "marcorez8/acestep-v15-xl-turbo-bf16")
        self.assertEqual(ours["lm_model_path"], "acestep-5Hz-lm-mine")


class ReloadTests(KeepsGpuConfig):
    def engine(self, **kw):
        self.dit, self.llm = FakeDit(), FakeLm()
        return service.EngineService(self.dit, self.llm, launch_params(**kw))

    def test_a_change_keeps_everything_else_as_it_runs(self):
        engine = self.engine()
        out = engine.reload({"config_path": "acestep-v15-turbo"})
        self.assertEqual(out["settings"], dict(engine.current(), config_path="acestep-v15-turbo"))
        call = self.dit.calls[-1]
        self.assertEqual(call["config_path"], "acestep-v15-turbo")
        self.assertEqual(call["quantization"], "int8_weight_only")
        self.assertTrue(call["offload_to_cpu"])
        self.assertIn("Model initialized", out["status"])

    def test_the_language_model_that_does_not_change_is_not_loaded_again(self):
        # A change of VAE took 50 s, half of them to load the language model that was already there.
        engine = self.engine()
        out = engine.reload({"vae_checkpoint": "scragvae", "lm_model_path": LMS[0], "init_llm": True, "backend": "pt"})
        self.assertEqual(self.llm.calls, [])
        self.assertIn("kept", out["status"])
        self.assertTrue(engine.current()["init_llm"])
        engine.reload({"lm_model_path": LMS[1]})
        engine.reload({"config_path": "acestep-v15-turbo"})
        self.assertEqual([c["lm_model_path"] for c in self.llm.calls], [LMS[1]])

    def test_a_change_of_language_model_alone_leaves_the_dit_and_its_lora(self):
        # 23 s to load the same DiT again, without its LoRA.
        engine = self.engine()
        out = engine.reload({"config_path": "acestep-v15-xl-turbo-bf16", "lm_model_path": LMS[1], "vae_checkpoint": engine.current()["vae_checkpoint"]})
        self.assertEqual((self.dit.calls, [c["lm_model_path"] for c in self.llm.calls]), ([], [LMS[1]]))
        self.assertIn("DiT kept", out["status"])
        self.assertEqual(engine.current()["lm_model_path"], LMS[1])
        engine.reload({"lm_model_path": LMS[0], "backend": "vllm"})  # it takes the memory left: as after a fresh start
        self.assertEqual(len(self.dit.calls), 1)
        engine.reload({"init_llm": False})
        self.assertEqual(len(self.dit.calls), 2)
        self.dit.model = None
        engine.reload({"init_llm": True, "backend": "pt"})  # no DiT to keep
        self.assertEqual(len(self.dit.calls), 3)

    def test_the_language_model_and_the_vae_changed_together_are_both_loaded(self):
        engine = self.engine()
        out = engine.reload({"config_path": "acestep-v15-xl-turbo-bf16", "lm_model_path": LMS[1], "vae_checkpoint": "scragvae"})
        self.assertEqual([c["vae_checkpoint"] for c in self.dit.calls], ["scragvae"])
        self.assertEqual([c["lm_model_path"] for c in self.llm.calls], [LMS[1]])
        self.assertNotIn("kept", out["status"])
        engine.reload({"lm_model_path": LMS[0], "vae_checkpoint": "scragvae"})  # then the LM alone: the VAE stays
        self.assertEqual((len(self.dit.calls), len(self.llm.calls)), (1, 2))
        self.assertEqual(engine.current()["vae_checkpoint"], "scragvae")

    def test_the_language_model_is_loaded_again_when_asked_with_nothing_else_or_when_it_is_not_sure(self):
        engine = self.engine()
        engine.reload({"lm_model_path": LMS[0]})  # nothing changes: the button is there to load it again
        self.assertEqual(len(self.llm.calls), 1)
        self.llm.status = "❌ 5Hz LM model not found"  # the former one stays loaded
        engine.reload({"lm_model_path": LMS[1]})
        self.llm.status = "✅ 5Hz LM initialized"
        self.assertEqual(engine.current()["lm_model_path"], LMS[0])
        engine.reload({"config_path": "acestep-v15-turbo"})
        self.assertEqual(len(self.llm.calls), 2)
        self.dit.status = "Error: boom"
        with self.assertRaises(service.ServiceError):
            engine.reload({"config_path": "broken", "lm_model_path": LMS[1]})  # the LM did change
        self.dit.status = "✅ ok"
        engine.reload({"config_path": "acestep-v15-xl-turbo"})
        self.assertEqual(self.llm.calls[-1]["lm_model_path"], LMS[0])
        for name, value in (("llm_initialized", False), ("llm_backend", "vllm")):  # vllm takes its memory from what is left
            before = len(self.llm.calls)
            with mock.patch.object(self.llm, name, value):
                engine.reload({"quantization": not engine.current()["quantization"]})
            self.assertEqual(len(self.llm.calls), before + 1, name)

    def test_a_language_model_that_did_not_load_is_not_in_the_settings_nor_tried_again(self):
        engine = self.engine()
        self.llm.status, self.llm.llm_initialized = "❌ Error initializing 5Hz LM: damaged", False
        out = engine.reload({"lm_model_path": LMS[1]})
        self.assertIn("❌ Error initializing 5Hz LM: damaged", out["status"])
        self.assertFalse(engine.current()["init_llm"])
        engine.reload({"config_path": "acestep-v15-turbo"})
        self.assertEqual(len(self.llm.calls), 1)
        self.llm.status, self.llm.llm_initialized = "✅ 5Hz LM initialized", True
        engine.reload({"lm_model_path": LMS[0], "init_llm": True})
        self.assertEqual((engine.current()["init_llm"], engine.current()["lm_model_path"]), (True, LMS[0]))

    def test_quantization_off_stays_off_after_a_model_change(self):
        # The page's form kept its start value: a model change put the quantization back, and a LoRA no longer loaded.
        engine = self.engine()
        engine.reload({"quantization": False})
        self.assertFalse(engine.current()["quantization"])
        engine.reload({"config_path": "acestep-v15-turbo"})
        self.assertIsNone(self.dit.calls[-1]["quantization"])

    def test_the_language_model_in_use_stays_after_a_change_that_does_not_name_it(self):
        engine = self.engine()
        engine.reload({"lm_model_path": LMS[1]})
        engine.reload({"quantization": False})
        self.assertEqual(self.llm.calls[-1]["lm_model_path"], LMS[1])
        self.assertEqual(engine.current()["lm_model_path"], LMS[1])

    def test_a_reload_forgets_what_stayed_on_the_card_with_the_former_model(self):
        gc_utils._stays_bytes = 6 * 1024 ** 3
        self.engine().reload({"config_path": MODELS[1]})
        self.assertEqual(gc_utils._stays_bytes, 0)

    def test_a_failed_reload_raises_the_engine_words_and_keeps_the_last_settings_that_worked(self):
        engine = self.engine()
        before = engine.current()
        self.dit.status = "Error initializing model: boom\n\nTraceback:\nlong"
        with self.assertRaises(service.ServiceError) as e:
            engine.reload({"config_path": "broken"})
        self.assertEqual(str(e.exception), "Error initializing model: boom")
        self.assertEqual(engine.current(), before)

    def test_the_quantization_the_engine_turned_off_itself_is_said_off(self):
        """Without torchao the DiT loads unquantized: the LoRA panel said "active" and refused to load a LoRA."""
        engine = self.engine()
        self.dit.quantization = None
        self.assertFalse(engine.current()["quantization"])
        self.assertFalse(engine.reload({"config_path": MODELS[0]})["settings"]["quantization"])
        self.assertIsNotNone(self.dit.calls[-1]["quantization"])  # still asked for: the next model may take it
        self.dit.quantization = "int8_weight_only"
        self.assertTrue(engine.current()["quantization"])

    def test_an_unknown_or_mistyped_setting_is_refused_by_name(self):
        engine = self.engine()
        for bad in ({"quantisation": True}, {"quantization": "no"}, {"config_path": ""}, {"config_path": None}):
            with self.assertRaises(tasks.RequestError) as e:
                engine.check(bad)
            self.assertIn(next(iter(bad)), str(e.exception))
        self.assertEqual(self.dit.calls, [])

    def test_a_reload_waits_for_the_generation_under_way(self):
        import threading

        engine = self.engine()
        with tasks.engine_lock:
            thread = threading.Thread(target=engine.reload, args=({"quantization": False},))
            thread.start()
            time.sleep(0.05)
            self.assertEqual(self.dit.calls, [])
        thread.join(5)
        self.assertEqual(len(self.dit.calls), 1)


if __name__ == "__main__":
    unittest.main()
