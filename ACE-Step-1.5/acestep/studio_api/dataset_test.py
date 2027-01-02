"""The Studio's training dataset, held by the engine: each action, its answer by name."""
import json
import os
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from acestep.studio_api import dataset, tasks
from acestep.training import path_safety


def a_song(folder, name, **kw):
    path = os.path.join(folder, name)
    with open(path, "wb") as f:
        f.write(b"audio")
    return dict({"id": name[:3], "audio_path": path, "filename": name, "caption": "pop", "genre": "", "lyrics": "la la",
                 "raw_lyrics": "", "formatted_lyrics": "", "bpm": 120, "keyscale": "C major", "timesignature": "4",
                 "duration": 61.26, "language": "sv", "is_instrumental": False, "custom_tag": "old_tag", "labeled": True,
                 "prompt_override": "genre"}, **kw)


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = os.path.realpath(folder.name)
        before = path_safety.get_safe_root()
        self.addCleanup(path_safety.set_safe_root, before)
        path_safety.set_safe_root(self.dir)
        self.path = self.write([a_song(self.dir, "one.mp3"), a_song(self.dir, "two.mp3", bpm=None, labeled=False, prompt_override=None)])
        self.data = dataset.StudioDataset()

    def write(self, samples, name="set.json"):
        path = os.path.join(self.dir, name)
        meta = {"name": "mine", "custom_tag": "old_tag", "tag_position": "prepend", "all_instrumental": False, "genre_ratio": 20}
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"metadata": meta, "samples": samples}, f)
        return path

    def saved(self, name="set.json"):
        with open(os.path.join(self.dir, name), encoding="utf-8") as f:
            return json.load(f)


class LoadTests(Case):
    def test_the_first_sample_the_table_and_the_settings_by_name(self):
        out = self.data.load(self.path)
        self.assertIn("Loaded dataset: mine", out["status"])
        self.assertEqual(out["count"], 2)
        self.assertEqual(out["table"]["headers"], ["#", "Filename", "Duration", "Lyrics", "Labeled", "BPM", "Key", "Caption"])
        self.assertEqual(out["table"]["data"][1][:2], [1, "two.mp3"])
        self.assertEqual(out["sample"], {
            "audio": os.path.join(self.dir, "one.mp3"), "filename": "one.mp3", "caption": "pop", "genre": "",
            "prompt_override": "Genre", "lyrics": "la la", "bpm": 120, "key_scale": "C major", "time_signature": "4",
            "duration": 61.3, "language": "sv", "instrumental": False, "raw_lyrics": ""})
        self.assertEqual(out["settings"], {"name": "mine", "custom_tag": "old_tag", "tag_position": "prepend",
                                           "all_instrumental": False, "genre_ratio": 20})

    def test_the_table_has_the_headers_of_the_page(self):
        import gradio as gr

        from acestep.ui.gradio.interfaces.training_dataset_tab_scan_settings import build_dataset_scan_and_settings_controls
        with gr.Blocks():
            page = build_dataset_scan_and_settings_controls()
        self.assertEqual(dataset.TABLE_HEADERS, page["audio_files_table"].headers)

    def test_a_failed_load_says_why_and_keeps_the_dataset_in_hand(self):
        self.data.load(self.path)
        for bad in (os.path.join(self.dir, "none.json"), "/etc/x.json", ""):
            out = self.data.load(bad)
            self.assertTrue(out["status"].startswith("❌"), out["status"])
            self.assertEqual((out["count"], out["settings"]), (0, None))
        self.assertEqual(self.data.sample(1)["filename"], "two.mp3")

    def test_a_song_whose_file_is_gone_loads_without_a_player(self):
        # The page refused the whole dataset (InvalidPathError) when it could not serve one song.
        os.remove(os.path.join(self.dir, "one.mp3"))
        out = self.data.load(self.path)
        self.assertEqual((out["count"], out["sample"]["audio"], out["sample"]["filename"]), (2, None, "one.mp3"))


class CurrentTests(Case):
    def test_nothing_in_hand(self):
        out = self.data.current()
        self.assertEqual((out["count"], out["path"], out["settings"]), (0, "", None))

    def test_the_dataset_in_hand_with_its_changes_not_saved(self):
        self.data.load(self.path)
        self.data.edit(0, "TEST5C", "", "Caption", "la", 100, "C major", "4", "fr", False)
        self.data.settings("new_tag", "append", False, 40)
        out = self.data.current()
        self.assertEqual((out["path"], out["count"], out["sample"]["caption"]), (self.path, 2, "TEST5C"))
        self.assertTrue(out["unsaved"])
        self.data.save(self.path, "mine")
        self.assertFalse(self.data.current()["unsaved"])
        self.data.edit(0, "TEST5C", "", "Caption", "la", 100, "C major", "4", "fr", False)
        self.data.load(self.path)
        self.assertFalse(self.data.current()["unsaved"])
        self.assertEqual((out["settings"]["custom_tag"], out["settings"]["genre_ratio"]), ("new_tag", 40))
        self.assertEqual(out["table"]["data"][0][5], 100)

    def test_its_path_follows_a_save_not_a_refused_one(self):
        self.data.load(self.path)
        other = os.path.join(self.dir, "other.json")
        self.data.save(other, "x")
        self.assertEqual(self.data.current()["path"], other)
        self.data.save(os.path.join(self.dir, "bare"), "x")  # the file written is bare.json
        self.assertEqual(self.data.current()["path"], os.path.join(self.dir, "bare.json"))
        self.data.save(other, "x")
        self.data.save("", "x")
        self.data.load(os.path.join(self.dir, "none.json"))
        self.assertEqual(self.data.current()["path"], other)


class EditTests(Case):
    def edit(self, **kw):
        return self.data.edit(**dict({"index": 1, "caption": "rock", "genre": "metal", "prompt_override": "Caption", "lyrics": "ho",
                                      "bpm": 96.6, "key_scale": "A minor", "time_signature": "5", "language": "sv",
                                      "instrumental": False}, **kw))

    def test_an_edit_reaches_the_table_the_preview_and_the_file(self):
        self.data.load(self.path)
        out = self.edit()
        self.assertEqual(out["status"], "✅ Updated: two.mp3")
        self.assertEqual(out["table"]["data"][1][4:6], ["✅", 97])
        self.assertEqual(self.data.sample(1)["prompt_override"], "Caption")
        self.assertIn("Dataset saved", self.data.save(self.path, "renamed"))
        song = self.saved()["samples"][1]
        # A language or a time signature outside the page's menus is kept: the page refused them.
        self.assertEqual((song["caption"], song["language"], song["timesignature"], song["bpm"]), ("rock", "sv", "5", 97))
        self.assertEqual(self.saved()["metadata"]["name"], "renamed")

    def test_the_settings_reach_the_file_an_emptied_tag_included(self):
        self.data.load(self.path)
        self.data.settings("new_tag", "append", False, 40)
        self.data.save(self.path, "mine")
        self.assertEqual([s["custom_tag"] for s in self.saved()["samples"]], ["new_tag"] * 2)
        self.assertEqual((self.saved()["metadata"]["tag_position"], self.saved()["metadata"]["genre_ratio"]), ("append", 40))
        # The page ignored an empty tag: the screen said "no tag" and the file kept the old one.
        self.data.settings("", "append", False, 40)
        self.data.save(self.path, "mine")
        self.assertEqual([s["custom_tag"] for s in self.saved()["samples"]], [""] * 2)
        self.assertEqual(self.saved()["metadata"]["custom_tag"], "")

    def test_the_instrumental_box_left_as_it_was_keeps_the_words_typed_by_hand(self):
        # "Save the dataset" sends the box each time: ticked, it wrote [Instrumental] over them, and the LoRA trained without them.
        self.data.load(self.path)
        self.data.settings("", "prepend", True, 0)
        self.assertEqual(self.data.sample(1)["lyrics"], "[Instrumental]")  # just ticked: every song
        self.edit(lyrics="my words", instrumental=False)
        self.data.settings("", "prepend", True, 0)
        self.data.save(self.path, "mine")
        songs = self.saved()["samples"]
        self.assertEqual((songs[1]["lyrics"], songs[1]["is_instrumental"], songs[1]["language"]), ("my words", False, "sv"))

    def test_the_box_left_unticked_keeps_a_song_said_instrumental_by_hand(self):
        path = self.write([a_song(self.dir, "one.mp3", raw_lyrics="from the text file")])
        self.data.load(path)
        self.edit(index=0, instrumental=True)
        self.data.settings("", "prepend", False, 0)
        self.assertEqual((self.data.sample(0)["lyrics"], self.data.sample(0)["instrumental"]), ("[Instrumental]", True))

    def test_the_box_still_applies_to_the_songs_nobody_wrote_about(self):
        # A file built before 3.10.5 marks them instrumental with the box unticked: their words could then not be transcribed.
        path = self.write([a_song(self.dir, "one.mp3", labeled=False, is_instrumental=True, lyrics="[Instrumental]")])
        self.data.load(path)
        self.data.settings("", "prepend", False, 0)
        self.assertFalse(self.data.sample(0)["instrumental"])

    def test_without_a_dataset_each_action_says_so(self):
        self.assertTrue(self.edit()["status"].startswith("❌"))
        self.assertTrue(self.data.save(self.path, "x").startswith("❌"))
        self.data.settings("t", "prepend", True, 0)
        self.assertEqual(self.data.sample(0)["filename"], "")


class EngineWorkTests(Case):
    def setUp(self):
        super().setUp()
        self.dit, self.llm = SimpleNamespace(model=object()), SimpleNamespace(llm_initialized=True)

    def test_labelling_changes_the_dataset_in_hand(self):
        self.data.load(self.path)

        def label(builder, dit_handler, llm_handler, only_unlabeled, skip_metas, **kw):
            self.assertIs(dit_handler, self.dit)
            self.assertEqual((only_unlabeled, skip_metas), (True, False))
            builder.samples[1].caption, builder.samples[1].labeled = "heard", True
            return builder.samples, "✅ Labeled 1"

        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.label_all_samples", label):
            out = self.data.label(self.dit, self.llm, skip_metas=False, format_lyrics=False, transcribe_lyrics=False, only_unlabeled=True)
        self.assertEqual(out["status"], "✅ Labeled 1")
        self.assertEqual(out["table"]["data"][1][4], "✅")
        self.assertEqual(self.data.sample(1)["caption"], "heard")

    def test_labelling_keeps_the_words_written_by_hand_unless_asked_to_transcribe(self):
        heard = {"caption": "heard", "genres": "", "lyrics": "what it heard", "language": "ms", "bpm": 90,
                 "timesignature": "4"}
        self.llm.understand_audio_from_codes = lambda **kw: (heard, "ok")
        path = self.write([a_song(self.dir, "one.mp3", lyrics="my words", raw_lyrics="of the text file", language="fr",
                                  timesignature="3"),
                           a_song(self.dir, "two.mp3", lyrics="[Instrumental]", labeled=False)])
        with mock.patch("acestep.training.dataset_builder_modules.label_single.get_audio_codes", return_value="codes"):
            self.data.load(path)
            self.data.label(self.dit, self.llm, True, False, False, False)
            first, second = self.data.sample(0), self.data.sample(1)
            self.assertEqual((first["caption"], first["lyrics"], first["language"]), ("heard", "my words", "fr"))
            self.assertEqual((second["lyrics"], second["language"]), ("what it heard", "ms"))
            self.assertEqual((first["time_signature"], second["time_signature"]), ("3", "4"))
            self.data.label(self.dit, self.llm, True, False, True, False)
            self.assertEqual(self.data.sample(0)["lyrics"], "what it heard")

    def test_formatting_takes_the_corrected_lyrics_not_the_text_file(self):
        seen = []

        def format_sample(lyrics, **kw):
            seen.append(lyrics)
            return SimpleNamespace(success=True, caption="c", lyrics=f"[Verse]\n{lyrics}", bpm=90, keyscale="", timesignature="", language="ms")

        path = self.write([a_song(self.dir, "one.mp3", lyrics="my words", raw_lyrics="of the text file", language="fr"),
                           a_song(self.dir, "two.mp3", lyrics="[Instrumental]", raw_lyrics="of the text file", labeled=False)])
        with mock.patch("acestep.training.dataset_builder_modules.label_single.get_audio_codes", return_value="codes"), \
             mock.patch("acestep.inference.format_sample", format_sample):
            self.data.load(path)
            self.data.label(self.dit, self.llm, True, True, False, False)
        self.assertEqual(seen, ["my words", "of the text file"])
        self.assertEqual((self.data.sample(0)["lyrics"], self.data.sample(0)["language"]), ("[Verse]\nmy words", "fr"))

    def test_labelling_without_a_language_model_says_so_and_keeps_the_table(self):
        self.data.load(self.path)
        out = self.data.label(self.dit, SimpleNamespace(llm_initialized=False), False, False, False, False)
        self.assertIn("LLM not initialized", out["status"])
        self.assertEqual(len(out["table"]["data"]), 2)

    def test_preprocessing_reads_the_file_and_waits_for_the_engine(self):
        seen = []

        def work(builder, dit_handler, output_dir, preprocess_mode, **kw):
            seen.append((len(builder.samples), output_dir, preprocess_mode))
            return [], "✅ Preprocessed 1/1 samples"

        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.preprocess_to_tensors", work):
            out = []
            thread = threading.Thread(target=lambda: out.append(self.data.preprocess(self.dit, self.path, "/out", "LoKr")))
            with tasks.engine_lock:
                thread.start()
                time.sleep(0.05)
                self.assertEqual(seen, [])
            thread.join(5)
            self.assertEqual(out, [{"status": "✅ Preprocessed 1/1 samples", "left_out": ["two.mp3"], "cut": [], "undescribed": [], "no_language": [], "wordless": []}])
        self.assertEqual(seen, [(2, "/out", "lokr")])
        self.assertTrue(self.data.preprocess(self.dit, os.path.join(self.dir, "none.json"), "/out", "LoRA")["status"].startswith("❌ Dataset not found"))


    def prepared(self, path):
        """The captions the tensors are made from, and the status."""
        seen = []

        def work(builder, **kw):
            seen.extend(s.caption for s in builder.samples)
            return [], "✅ Preprocessed 1/1 samples"

        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.preprocess_to_tensors", work):
            return seen, self.data.preprocess(self.dit, path, "/out", "LoRA")["status"]

    def test_preprocessing_names_the_songs_it_leaves_out(self):
        # A song nobody labelled nor edited is not trained on: "2/2" said that all were there.
        songs = [a_song(self.dir, "one.mp3", caption="pop"), a_song(self.dir, "two.mp3", caption=""), a_song(self.dir, "three.mp3", caption="folk")]
        songs[1]["labeled"] = False
        self.write(songs)
        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.preprocess_to_tensors", return_value=([], "✅ Preprocessed 2/2 samples")):
            out = self.data.preprocess(self.dit, self.path, "/out", "LoRA")
        self.assertEqual(out, {"status": "✅ Preprocessed 2/2 samples", "left_out": ["two.mp3"], "cut": [], "undescribed": [], "no_language": [], "wordless": []})

    def test_preprocessing_names_the_songs_cut_and_those_without_a_description(self):
        self.write([a_song(self.dir, "one.mp3", duration=275), a_song(self.dir, "two.mp3", duration=240, caption="", custom_tag="", prompt_override=None),
                    a_song(self.dir, "three.mp3", duration=300, labeled=False), a_song(self.dir, "four.mp3", caption="", custom_tag="tag", prompt_override=None)])
        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.preprocess_to_tensors", return_value=([], "ok")):
            out = self.data.preprocess(self.dit, self.path, "/out", "LoRA")
        self.assertEqual(out, {"status": "ok", "left_out": ["three.mp3"], "cut": ["one.mp3"], "undescribed": ["two.mp3"], "no_language": [], "wordless": []})

    def test_preprocessing_names_the_sung_songs_without_a_language(self):
        sung = "[Verse]\nMwen la"
        self.write([a_song(self.dir, "fr.mp3", lyrics=sung, language="fr"), a_song(self.dir, "unknown.mp3", lyrics=sung, language="unknown"),
                    a_song(self.dir, "empty.mp3", lyrics=sung, language=None), a_song(self.dir, "other.mp3", lyrics=sung, language="klingon"),
                    a_song(self.dir, "left.mp3", lyrics=sung, language="unknown", labeled=False),
                    a_song(self.dir, "silent.mp3", lyrics="[Instrumental]", language="unknown"),
                    a_song(self.dir, "tags.mp3", lyrics="[Intro]\n[Guitar solo]\n...", language="unknown")])
        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.preprocess_to_tensors", return_value=([], "ok")):
            out = self.data.preprocess(self.dit, self.path, "/out", "LoRA")
        self.assertEqual(out["no_language"], ["unknown.mp3", "empty.mp3", "other.mp3"])

    def test_a_humming_is_neither_without_words_nor_without_a_language(self):
        # No language has a "mmm mmm": "Preprocess" asked to choose one.
        sung = {"hum.mp3": "[Verse]\nMmm mmm, mmm", "ah.mp3": "ah aha ahaha\nah aha ahaha", "mixed.mp3": "Ooh ooh la la\nMwen la"}
        self.write([a_song(self.dir, name, lyrics=lyrics, language="unknown", is_instrumental=False) for name, lyrics in sung.items()])
        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.preprocess_to_tensors", return_value=([], "ok")):
            out = self.data.preprocess(self.dit, self.path, "/out", "LoRA")
        self.assertEqual((out["no_language"], out["wordless"]), (["mixed.mp3"], []))

    def test_preprocessing_names_the_sung_songs_without_words(self):
        # A voice whose lyrics say "[Instrumental]" taught the LoRA to sing where no words are asked for.
        self.write([a_song(self.dir, "sung.mp3", lyrics="[Verse]\nMwen la", is_instrumental=False), a_song(self.dir, "voice.mp3", lyrics="[Instrumental]", is_instrumental=False),
                    a_song(self.dir, "empty.mp3", lyrics="", is_instrumental=False), a_song(self.dir, "band.mp3", lyrics="[Instrumental]", is_instrumental=True),
                    a_song(self.dir, "left.mp3", lyrics="", is_instrumental=False, labeled=False)])
        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.preprocess_to_tensors", return_value=([], "ok")):
            out = self.data.preprocess(self.dit, self.path, "/out", "LoRA")
        self.assertEqual(out["wordless"], ["voice.mp3", "empty.mp3"])

    def test_preprocessing_writes_first_what_was_not_saved(self):
        # The file was read again over the labels and the edits in hand: they were lost without a word.
        self.data.load(self.path)
        self.data.edit(0, "by hand", "", "Caption", "la", 100, "C major", "4", "fr", False)
        self.assertEqual(self.prepared(os.path.join(self.dir, ".", "set.json"))[0], ["by hand", "pop"])
        self.assertEqual(self.saved()["samples"][0]["caption"], "by hand")
        self.assertEqual(self.saved()["metadata"]["name"], "mine")
        self.assertEqual(self.data.sample(0)["caption"], "by hand")

    def test_preprocessing_with_nothing_unsaved_takes_the_file_as_it_is(self):
        self.data.load(self.path)
        self.write([a_song(self.dir, "one.mp3", caption="corrected in the file")])
        self.assertEqual(self.prepared(self.path)[0], ["corrected in the file"])

    def test_preprocessing_another_file_keeps_the_dataset_in_hand(self):
        self.data.load(self.path)
        self.data.edit(0, "by hand", "", "Caption", "la", 100, "C major", "4", "fr", False)
        other = self.write([a_song(self.dir, "three.mp3", caption="other")], "other.json")
        self.assertEqual(self.prepared(other)[0], ["other"])
        self.assertEqual((self.data.current()["path"], self.data.sample(0)["caption"]), (self.path, "by hand"))
        self.assertEqual(self.saved("other.json")["samples"][0]["caption"], "other")

    def test_preprocessing_stops_when_the_changes_cannot_be_written(self):
        self.data.load(self.path)
        self.data.edit(0, "by hand", "", "Caption", "la", 100, "C major", "4", "fr", False)
        with mock.patch("acestep.training.dataset_builder.DatasetBuilder.save_dataset", return_value="❌ Failed to save dataset: disk full"):
            seen, status = self.prepared(self.path)
        self.assertEqual(seen, [])
        self.assertIn("disk full", status)
        self.assertEqual(self.data.sample(0)["caption"], "by hand")


class RouteTests(Case):
    def test_the_routes(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        from acestep.studio_api.routes import router
        app = FastAPI()
        app.state.dit_handler, app.state.llm_handler = SimpleNamespace(model=None), None
        app.state.studio_dataset = self.data
        app.include_router(router)
        client = TestClient(app)

        def post(route, **body):
            r = client.post(f"/v1/studio/dataset/{route}", json=body)
            self.assertEqual(r.status_code, 200, r.text)
            return r.json()

        def done(route, **body):
            task = post(route, **body)["task_id"]
            for _ in range(200):
                r = client.get(f"/v1/studio/tasks/{task}").json()
                if r["status"] != "running":
                    return r["result"]
                time.sleep(0.01)

        self.assertEqual(post("load", path=self.path)["count"], 2)
        self.assertEqual(client.get("/v1/studio/dataset").json()["path"], self.path)
        self.assertEqual(client.get("/v1/studio/dataset/samples/1").json()["filename"], "two.mp3")
        self.assertIn("Updated", post("edit", index=0, caption="x", genre="", prompt_override="Genre", lyrics="", bpm=None,
                                      key_scale="", time_signature="", language="fr", instrumental=False)["status"])
        self.assertEqual(post("settings", custom_tag="t", tag_position="replace", all_instrumental=False, genre_ratio=0), {"ok": True})
        self.assertIn("saved", post("save", path=self.path, name="n")["status"])
        self.assertIn("Model not initialized", done("label")["status"])
        self.assertIn("Model not initialized", done("preprocess", path=self.path, output_dir="/out", mode="LoRA")["status"])
        self.assertIn("Directory not found", post("tensors", path=os.path.join(self.dir, "t"))["status"])
        self.assertEqual(client.post("/v1/studio/dataset/load", json={}).status_code, 422)


if __name__ == "__main__":
    unittest.main()
