const fs = require("fs")
const path = require("path")
const { execFileSync } = require("child_process")
const { env, compatEnv, compatibility } = require("./runtime")

function hasNvidiaGpu(kernel) {
  if (kernel.gpu === "nvidia") return true
  if (kernel.gpus?.some(g => /nvidia|geforce|rtx|gtx|quadro|tesla/i.test(`${g.model || ""} ${g.name || ""}`))) return true
  if (/nvidia|geforce|rtx|gtx/i.test(kernel.gpu_model || "")) return true
  if (["amd", "intel", "none"].includes(kernel.gpu)) return false
  try {
    if (fs.readFileSync(path.join(__dirname, "app", "installed"), "utf8").trim() === "native") return true
  } catch {}
  if (process.platform === "win32" && kernel.platform === "win32") {
    try {
      execFileSync("nvidia-smi", ["-L"], { stdio: "ignore", timeout: 3000 })
      return true
    } catch {}
  }
  return false
}

module.exports = async (kernel) => {
  const windows = kernel.platform === "win32"
  const x64 = ["x64", "x86_64", "amd64"].includes(kernel.arch)
  const architectures = { darwin: ["arm64"], win32: ["x64", "x86_64", "amd64"], linux: ["x64", "x86_64", "amd64", "arm64"] }
  if (!architectures[kernel.platform]?.includes(kernel.arch)) {
    throw new Error("ACE Music requires Apple silicon, Windows x64, or Linux x64/ARM64.")
  }
  const nativeSetup = kernel.platform === "darwin" || (x64 && hasNvidiaGpu(kernel))
  const installer = windows ? "install.ps1" : "install.sh"
  const releaseBaseUrl = "https://github.com/AISpread-dot/ACE-Music-V1-Flash/releases/latest/download"
  // ACE Music passes --managed-python to uv, which conflicts with Pinokio's Python preference.
  const nativeInstall = windows
    ? `set "UV_PYTHON_PREFERENCE=" && set "ACEMUSIC_RELEASE_BASE_URL=${releaseBaseUrl}" && powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -Prefix bin && powershell -NoProfile -ExecutionPolicy Bypass -File ../start-windows.ps1 -Prepare`
    : `env -u UV_PYTHON_PREFERENCE ACEMUSIC_RELEASE_BASE_URL=${releaseBaseUrl} sh install.sh --prefix bin`

  const run = [{
    // A running copy of the old update.js can still call Install after pulling this release.
    when: "{{running('update.js')}}",
    method: "log",
    params: { raw: "Launcher updated. Use Update ACE Music to refresh the app and models." },
    next: null
  }]
  const device = compatibility(kernel)
  if (device) {
    run.push({
      when: "{{args && args.compat === 'cpp'}}",
      method: "shell.run",
      params: {
        path: "app/compat",
        env: compatEnv,
        venv: "env",
        venv_python: "3.13",
        message: `python ../../setup-cpp.py ${device} --compat && node -e "require('fs').writeFileSync('installed', 'cpp')"`
      },
      next: null
    })
  }
  if (nativeSetup) {
    run.push({
      when: `{{exists('app/${installer}')}}`,
      method: "fs.rm",
      params: { path: "app/" + installer }
    }, {
      method: "fs.download",
      params: {
        url: `${releaseBaseUrl}/${installer}`,
        path: "app/" + installer
      }
    })
  }
  const cppTarget = kernel.arch === "x64" && ["amd", "intel"].includes(kernel.gpu) ? "vulkan" : "cpu"
  const setup = nativeSetup ? nativeInstall : "python ../setup-cpp.py " + cppTarget
  const backend = nativeSetup ? "native" : "cpp"
  run.push({
    method: "shell.run",
    params: {
      path: "app",
      env,
      ...(nativeSetup ? {} : { venv: "env", venv_python: "3.13" }),
      message: `${setup} && node -e "require('fs').writeFileSync('installed', '${backend}')"`
    }
  })
  return { requires: { bundle: "ai" }, run }
}
