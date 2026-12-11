const metadata = require("./pinokio.json")

module.exports = {
  version: "7.0",
  ...metadata,
  menu: async (kernel, info) => {
    for (const [script, label] of [["update.js", "Updating"], ["install.js", "Installing"], ["reset.js", "Resetting"]]) {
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
    if (info.exists("app/installed") && info.exists(binary)) {
      return [
        { default: true, icon: "fa-solid fa-play", text: "Start", href: "start.js" },
        { icon: "fa-solid fa-rotate", text: "Update", href: "update.js" },
        reset
      ]
    }
    const install = { default: true, icon: "fa-solid fa-download", text: "Install", href: "install.js" }
    return info.exists("app") ? [install, reset] : [install]
  }
}
