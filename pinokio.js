const { compatibility, installedCpp } = require("./runtime")
const metadata = require("./pinokio.json")

module.exports = {
  version: "7.0",
  ...metadata,
  menu: async (kernel, info) => {
    for (const [script, label] of [["update.js", "Updating Launcher"], ["install.js", "Installing ACE Music"], ["reset.js", "Resetting"]]) {
      if (info.running(script)) {
        return [{ default: true, icon: "fa-solid fa-terminal", text: label, href: script }]
      }
    }
    if (info.running("start.js")) {
      const local = info.local("start.js")
      const terminal = { icon: "fa-solid fa-terminal", text: "Terminal", href: "start.js" }
      if (local && local.url) {
        return [{ default: true, icon: "fa-solid fa-music", text: "Open Web UI", href: local.url }, terminal]
      }
      return [{ ...terminal, default: true }]
    }
    const reset = {
      icon: "fa-solid fa-rotate-left", text: "Reset", href: "reset.js",
      confirm: "Remove the installed program, runtime and default model downloads? Your song library and settings will be kept."
    }
    const program = kernel.platform === "win32" ? "bin/acemusic.exe" : "bin/acemusic"
    const update = { icon: "fa-solid fa-rotate", text: "Update Launcher", href: "update.js" }
    // Older updates removed the marker before checking existing weights.
    const hasModels = () => info.exists("app/runtime") &&
      info.exists("data/config/acemusic/settings.json") &&
      info.exists("data/acemusic/models/dit/weights.safetensors") &&
      info.exists("data/acemusic/models/decoder/weights.safetensors") &&
      ["lm", "lm-int4", "lm-int8", "lm-fp8", "lm-mxfp8"].some(name =>
        info.exists(`data/acemusic/models/${name}/model.safetensors`))
    const installed = info.exists("app/" + program) && (info.exists("app/installed") || hasModels())
    const cpp = installed && installedCpp()
    const extra = []
    const startOption = (text, compat) => ({
      icon: "fa-solid fa-play", text, href: "start.js", params: { compat }
    })
    const device = compatibility(kernel)
    const separate = info.exists("app/compat/installed") && info.exists("app/compat/" + program)
    if (info.exists("app/compat")) {
      reset.confirm = "Remove both installations, compatibility settings and default model downloads? Your song library and standard settings will be kept."
    }
    const startCpp = startOption("Start C++ compatibility mode", "cpp")
    if (installed && separate) extra.push(startCpp)
    if (cpp) {
      if (device) extra.push(startOption(device === "cpu" ? "Start with CPU audio" : "Start staged", "memory"))
    } else if (installed && !device && kernel.platform === "win32" && kernel.gpu === "nvidia" &&
               (!kernel.vram || kernel.vram === 8)) {
      extra.push(startOption("Start in 8 GB mode", "low-memory"))
    }
    if (device && (!cpp || device === "cpu" || separate)) {
      extra.push({
        icon: "fa-solid fa-download",
        text: (separate ? "Update" : "Install") + (device === "cpu" ? " CPU" : " Vulkan") + " compatibility mode",
        href: "install.js",
        params: { compat: "cpp" },
        confirm: "Set up a separate C++ installation? This copies or downloads model weights and needs extra disk space for GGUF conversion. Your normal installation is kept."
      })
    }
    if (installed) {
      return [
        { default: true, icon: "fa-solid fa-play", text: "Start", href: "start.js" },
        update,
        { icon: "fa-solid fa-download", text: "Update ACE Music", href: "install.js" },
        reset,
        ...extra
      ]
    }
    const install = { default: true, icon: "fa-solid fa-download", text: "Install", href: "install.js" }
    if (separate) return [{ ...startCpp, default: true }, { ...install, default: false }, update, reset, ...extra]
    return info.exists("app") ? [install, update, reset, ...extra] : [install, ...extra]
  }
}
