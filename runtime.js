const fs = require("fs")
const path = require("path")

// Install and Start must use the same runtime, model library and settings.
const env = {
  ACEMUSIC_RUNTIME_DIR: "{{path.resolve(cwd, 'app/runtime')}}",
  XDG_CONFIG_HOME: "{{path.resolve(cwd, 'data/config')}}",
  XDG_DATA_HOME: "{{path.resolve(cwd, 'data')}}"
}

// The optional backend must not replace the main executable, settings or weights.
const compatEnv = {
  ...env,
  ACEMUSIC_RUNTIME_DIR: "{{path.resolve(cwd, 'app/compat/runtime')}}",
  XDG_CONFIG_HOME: "{{path.resolve(cwd, 'app/compat/config')}}"
}

function isT4(kernel) {
  return kernel.platform === "linux" && kernel.gpu === "nvidia" &&
    kernel.gpus?.length === 1 && /^(?:tesla|nvidia) t4$/i.test(kernel.gpus[0].model)
}

// Hardware detection only controls which extra actions are offered.
function compatibility(kernel) {
  if (kernel.arch !== "x64" || !["linux", "win32"].includes(kernel.platform)) return null
  if (kernel.gpu === "nvidia") {
    if (isT4(kernel)) return null
    const model = kernel.gpu_model || kernel.gpus?.find(gpu => /nvidia/i.test(gpu.name))?.model ||
      kernel.gpus?.[0]?.model || ""
    const sm = /^sm_(\d+)$/i.exec(kernel.gpu_target)
    const legacy = sm ? Number(sm[1]) < 80 : /\b(?:GTX\s*\d{3,4}|RTX\s*20[678]0|T4\b)/i.test(model)
    if (!legacy) return null
  } else if (!["amd", "intel"].includes(kernel.gpu)) {
    return null
  }
  return kernel.vram > 0 && kernel.vram < 8 ? "cpu" : "vulkan"
}

function installedCpp() {
  const marker = path.join(__dirname, "app", "installed")
  return fs.existsSync(marker) && fs.readFileSync(marker, "utf8") === "cpp"
}

module.exports = { env, compatEnv, compatibility, isT4, installedCpp }
