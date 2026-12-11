"""Prepare upstream's C++ workers for machines outside its automatic CUDA/MLX setup."""

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen


REPO = "https://github.com/ACE-Music/ACE-Music-V1-Flash"
WINDOWS = sys.platform == "win32"
SUFFIX = ".exe" if WINDOWS else ""


def run(*args, **options):
    subprocess.run(args, check=True, **options)


def download(url, path):
    run("curl", "-fLsS", "--retry", "3", "-o", path, url)


def extract_source(url, directory):
    directory.mkdir()
    archive = directory.with_suffix(".tar.gz")
    download(url, archive)
    run("tar", "-xzf", archive, "--strip-components=1", "-C", directory)


def release_asset(base, name, folder):
    archive = folder / name
    download(f"{base}/{name}", archive)
    checksum = folder / (name + ".sha256")
    download(f"{base}/{name}.sha256", checksum)
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest.lower() != checksum.read_text().split()[0].lower():
        raise ValueError(f"Checksum mismatch for {name}")
    return archive


def install_workers(base, system, arch, device, work):
    extension = "zip" if WINDOWS else "tar.gz"
    destination = Path("cpp").resolve()
    for backend in ([device, "cpu"] if device == "vulkan" else [device]):
        workers = release_asset(base, f"acemusic-cpp-{system}-{arch}-{backend}.{extension}", work)
        cpp = work / backend
        shutil.unpack_archive(workers, cpp)
        # The upstream packaging test uses an unknown device to list available backends.
        try:
            probe = subprocess.run([cpp / ("acemusic-audio" + SUFFIX), "--device", "probe"],
                                   capture_output=True, timeout=60)
        except OSError:
            if backend != "vulkan":
                raise
        else:
            available = probe.stderr.partition(b"Available:")[2]
            if b"CPU" in available and (backend != "vulkan" or b"Vulkan" in available):
                if destination.exists():
                    destination.rename(work / "previous-workers")
                cpp.rename(destination)
                return destination
        if backend == "vulkan":
            print("Vulkan is unavailable. Preparing the CPU workers.", flush=True)
    raise RuntimeError("The ACE Music workers could not load on this computer.")


def install_cpp(device, work):
    with urlopen("https://api.github.com/repos/ACE-Music/ACE-Music-V1-Flash/releases/latest", timeout=30) as reply:
        tag = json.load(reply)["tag_name"]
    base = f"{REPO}/releases/download/{tag}"
    source = work / "source"
    extract_source(f"{REPO}/archive/refs/tags/{tag}.tar.gz", source)
    arm = platform.machine().lower() in {"arm64", "aarch64"}
    system = "windows" if WINDOWS else "linux"
    arch = "arm64" if arm else "x64"
    cpp = install_workers(base, system, arch, device, work)

    binary = Path("bin", "acemusic" + SUFFIX).resolve()
    binary.parent.mkdir(exist_ok=True)
    if arm:
        # The Linux ARM64 release ships model workers only. Build its matching HTTP service.
        tools = Path("build-tools").resolve()
        if not (tools / "bin/cargo").is_file():
            run("conda", "create", "-y", "-p", tools, "-c", "conda-forge", "rust>=1.89", "c-compiler")
        run("conda", "run", "-p", tools, "cargo", "build", "--release", "--locked", "-p", "acemusic", cwd=source)
        shutil.copy2(source / "target/release/acemusic", binary)
    else:
        name = "acemusic-windows-amd64.zip" if WINDOWS else "acemusic-linux-x86_64.tar.gz"
        archive = release_asset(base, name, work)
        if WINDOWS:
            run("powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                source / "src/tools/install.ps1", "-Archive", archive, "-Prefix", binary.parent)
        else:
            run("sh", source / "src/tools/install.sh", "--archive", archive, "--prefix", binary.parent)

    # Install the release's locked base packages into the Pinokio environment.
    os.environ["UV_PROJECT_ENVIRONMENT"] = sys.prefix
    run("uv", "sync", "--project", source, "--frozen", "--no-dev", "--no-editable", "--python", sys.executable)
    run(binary, "download", "--precision", "bf16")
    settings = Path(os.environ["XDG_CONFIG_HOME"], "acemusic", "settings.json")
    models = Path(json.loads(settings.read_text(encoding="utf-8"))["models"])
    convert_models(source, cpp, models, work)


def convert_models(source, cpp, models, work):
    # The converter needs a different Transformers version from the inference workers.
    cmake = (source / "src/cpp/CMakeLists.txt").read_text()
    revision = re.search(r"set\(LLAMA_REVISION ([0-9a-f]{40})\)", cmake)
    if not revision:
        raise ValueError("Could not find this release's llama.cpp converter revision")
    llama = work / "llama"
    extract_source(f"https://github.com/ggml-org/llama.cpp/archive/{revision[1]}.tar.gz", llama)
    conversion_env = work / "conversion-env"
    run("uv", "venv", "--python", sys.executable, conversion_env)
    python = conversion_env / ("Scripts/python.exe" if WINDOWS else "bin/python")
    run("uv", "pip", "install", "--python", python, "-r",
        llama / "requirements/requirements-convert_hf_to_gguf.txt", llama / "gguf-py")
    converters = source / "src/cpp/convert"
    output = models / "gguf"
    output.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=output) as staging:
        stage = Path(staging)
        run(python, llama / "convert_hf_to_gguf.py", models / "lm", "--outfile", work / "base.gguf", "--outtype", "f16")
        run(python, converters / "convert_lm.py", "--gguf", work / "base.gguf", "--lm", models / "lm", "--out", work / "lm.gguf")
        quantized = stage / "lm-Q4_K_M.gguf"
        run(cpp / ("llama-quantize" + SUFFIX), work / "lm.gguf", quantized, "Q4_K_M")
        # The audio worker opens lm.gguf for the tokenizer even when the LM uses Q4.
        try:
            os.link(quantized, stage / "lm.gguf")
        except OSError:
            shutil.copyfile(quantized, stage / "lm.gguf")
        run(python, converters / "convert_dit.py", "--dit", models / "dit", "--out", stage / "dit.gguf")
        run(python, converters / "convert_audio_decoder.py", "--decoder", models / "decoder",
            "--out", stage / "decoder.gguf", "--f16")
        for file in stage.iterdir():
            file.replace(output / file.name)


if __name__ == "__main__":
    with TemporaryDirectory(dir=Path.cwd()) as temporary:
        install_cpp(sys.argv[1], Path(temporary))
