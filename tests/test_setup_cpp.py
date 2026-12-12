"""Model-free C++ installer tests. Run with python -m unittest discover -s tests."""

import io
import json
import os
import runpy
import subprocess
import sys
import unittest
from contextlib import chdir
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, call, patch


SCRIPT = Path(__file__).resolve().parents[1] / "setup-cpp.py"


class SetupTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory(prefix="ACE test "))).resolve()
        self.compat = self.root / "app/compat"
        self.compat.mkdir(parents=True)
        self.data = self.root / "data"
        self.settings = self.data / "config/acemusic/settings.json"
        self.settings.parent.mkdir(parents=True)
        self.saved = json.dumps({"models": str(self.root / "custom models")})
        self.settings.write_text(self.saved, encoding="utf-8")
        self.enterContext(patch("platform.machine", return_value="x86_64"))
        self.enterContext(patch.dict(os.environ, XDG_DATA_HOME=str(self.data), XDG_CONFIG_HOME=str(self.data / "config")))

    def install(self, folder, *flags):
        with chdir(folder), patch.object(sys, "argv", [str(SCRIPT), "cpu", *flags]):
            setup = runpy.run_path(str(SCRIPT))["install_cpp"]
            run, convert = Mock(), Mock()
            with patch.dict(setup.__globals__, __file__=str(self.root / SCRIPT.name),
                            urlopen=Mock(return_value=io.BytesIO(b'{"tag_name":"v0.1.1"}')),
                            extract_source=Mock(), release_asset=Mock(), install_workers=Mock(),
                            run=run, convert_models=convert), patch.object(sys, "prefix", str(folder / "env")):
                setup("cpu", self.root)
            self.assertEqual(self.settings.read_text(encoding="utf-8"), self.saved)
            return run.call_args.args[1:], convert.call_args.args[2]

    def test_standard_uses_saved_model_directory(self):
        command, models = self.install(self.root / "app")
        self.assertEqual(command, ("download", "--precision", "bf16"))
        self.assertEqual(models, self.root / "custom models")

    def test_compat_keeps_settings_and_weights_separate(self):
        original = self.data / "acemusic/models/dit/weights.safetensors"
        original.parent.mkdir(parents=True)
        original.write_bytes(b"original")
        command, models = self.install(self.compat, "--compat")
        self.assertEqual(models, self.compat / "models")
        self.assertEqual(command, ("download", "--precision", "bf16", "--models", models))
        self.assertEqual(Path(os.environ["XDG_CONFIG_HOME"]), self.compat / "config")
        copied = models / "dit/weights.safetensors"
        self.assertEqual(copied.read_bytes(), b"original")
        copied.write_bytes(b"updated")
        self.install(self.compat, "--compat")
        self.assertEqual(copied.read_bytes(), b"updated")
        self.assertEqual(original.read_bytes(), b"original")

    def test_compat_refuses_standard_install_directory(self):
        with self.assertRaisesRegex(RuntimeError, "app/compat"):
            self.install(self.root / "app", "--compat")

    def test_read_converter_revision_retries_utf8_only_after_decode_error(self):
        convert = runpy.run_path(str(SCRIPT))["convert_models"]
        cmake = "set(LLAMA_REVISION " + "a" * 40 + ")"
        for retry in (False, True):
            with self.subTest(retry=retry):
                failure = UnicodeDecodeError("cp1252", b"\x81", 0, 1, "undefined")
                with patch.object(Path, "read_text", side_effect=[failure, cmake] if retry else [cmake]) as read, \
                        patch.dict(convert.__globals__, extract_source=Mock(), run=Mock(), COMPAT=False), \
                        patch("os.link"):
                    convert(self.root, self.root, self.root, self.root)
                self.assertEqual(read.call_args_list, [call(), call(encoding="utf-8")] if retry else [call()])

    def test_windows_tar_retries_with_relative_paths_only_on_failure(self):
        extract = runpy.run_path(str(SCRIPT))["extract_source"]
        for retry in (False, True):
            with self.subTest(retry=retry):
                directory = self.root / ("retry" if retry else "success")
                archive = directory.with_suffix(".tar.gz")
                run = Mock(side_effect=[subprocess.CalledProcessError(2, "tar"), None] if retry else [None])
                with patch.dict(extract.__globals__, WINDOWS=True, download=Mock(), run=run):
                    extract("url", directory)
                expected = [call("tar", "-xzf", archive, "--strip-components=1", "-C", directory)]
                if retry:
                    expected.append(call("tar", "-xzf", archive.name, "--strip-components=1",
                                         "-C", directory.name, cwd=self.root))
                self.assertEqual(run.call_args_list, expected)

    def check_workers(self, backends, *results):
        workers = runpy.run_path(str(SCRIPT))["install_workers"]
        release = Mock()

        def unpack(archive, folder):
            folder.mkdir()
            (folder / "backend").write_text(folder.name)

        with chdir(self.compat), patch.dict(workers.__globals__, WINDOWS=True, SUFFIX=".exe", release_asset=release), \
                patch("shutil.unpack_archive", side_effect=unpack), \
                patch("subprocess.run", side_effect=results):
            destination = workers("url", "windows", "x64", backends[0], self.root)
        self.assertEqual(destination, self.compat / "cpp")
        self.assertEqual((destination / "backend").read_text(), backends[-1])
        self.assertEqual(release.call_args_list, [
            call("url", f"acemusic-cpp-windows-x64-{name}.zip", self.root) for name in backends
        ])

    def test_working_vulkan_workers_are_kept(self):
        self.check_workers(["vulkan"], subprocess.CompletedProcess([], 1, stderr=b"Available: Vulkan0 CPU"))

    def test_cpu_workers_need_no_vulkan_device(self):
        self.check_workers(["cpu"], subprocess.CompletedProcess([], 1, stderr=b"Available: CPU"))

    def test_missing_vulkan_device_falls_back_to_cpu(self):
        cpu = subprocess.CompletedProcess([], 1, stderr=b"Available: CPU")
        self.check_workers(["vulkan", "cpu"], cpu, cpu)

    def test_slow_vulkan_probe_falls_back_to_cpu(self):
        cpu = subprocess.CompletedProcess([], 1, stderr=b"Available: CPU")
        self.check_workers(["vulkan", "cpu"], subprocess.TimeoutExpired("probe", 60), cpu)
