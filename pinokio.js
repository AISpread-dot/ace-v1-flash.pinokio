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
    const binary = kernel.platform === "win32" ? "app/bin/acemusic.exe" : "app/bin/acemusic"
    const update = { icon: "fa-solid fa-rotate", text: "Update Launcher", href: "update.js" }
    // Older updates removed the marker before checking existing weights.
    const hasModels = () => info.exists("app/runtime") &&
      info.exists("data/config/acemusic/settings.json") &&
      info.exists("data/acemusic/models/dit/weights.safetensors") &&
      info.exists("data/acemusic/models/decoder/weights.safetensors") &&
      ["lm", "lm-int4", "lm-int8", "lm-fp8", "lm-mxfp8"].some(name =>
        info.exists(`data/acemusic/models/${name}/model.safetensors`))
    if (info.exists(binary) && (info.exists("app/installed") || hasModels())) {
      return [
        { default: true, icon: "fa-solid fa-play", text: "Start", href: "start.js" },
        update,
        { icon: "fa-solid fa-download", text: "Update ACE Music", href: "install.js" },
        reset
      ]
    }
    const install = { default: true, icon: "fa-solid fa-download", text: "Install", href: "install.js" }
    return info.exists("app") ? [install, update, reset] : [install]
  }
}
