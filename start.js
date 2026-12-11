const fs = require("fs")
const path = require("path")
const env = require("./runtime")

module.exports = async (kernel) => {
  const marker = path.join(__dirname, "app", "installed")
  const cpp = fs.existsSync(marker) && fs.readFileSync(marker, "utf8") === "cpp"
  const windows = kernel.platform === "win32"
  const program = windows ? "bin\\acemusic.exe" : "./bin/acemusic"
  let command = windows && !cpp
    ? "powershell -NoProfile -ExecutionPolicy Bypass -File ../start-windows.ps1"
    : program + " serve" + (cpp ? " --backend cpp" : "")
  if (!cpp && kernel.platform === "linux" && kernel.gpu === "nvidia" &&
      kernel.gpus?.length === 1 && /^(?:tesla|nvidia) t4$/i.test(kernel.gpus[0].model)) {
    command = "python ../start-t4.py"
  }
  const python = kernel.platform === "win32" ? "app/env/Scripts/python.exe" : "app/env/bin/python"
  return {
    daemon: true,
    run: [{
      method: "shell.run",
      params: {
        path: "app",
        env: cpp ? {
          ...env,
          ACEMUSIC_PYTHON: path.join(__dirname, python),
          ACEMUSIC_CPP_DIR: path.join(__dirname, "app", "cpp")
        } : env,
        message: command,
        on: [{
          // The duplicate-service error includes the other service's URL.
          event: "/An ACE Music service is already running/i",
          break: true
        }, {
          event: "/(http:\\/\\/[0-9.:]+)/",
          done: true
        }]
      }
    }, {
      // The server starts listening before its language and audio models are ready.
      method: "shell.run",
      params: {
        env: { ACE_STARTUP_URL: "{{input.event[1]}}" },
        message: "node wait-ready.js",
        on: [{
          event: "/ACE Music startup failed/i",
          break: true
        }, {
          event: "/(http:\\/\\/[0-9.:]+)/",
          done: true
        }]
      }
    }, {
      method: "local.set",
      params: { url: "{{input.event[1]}}" }
    }]
  }
}
