const fs = require("fs")
const path = require("path")
const { env, compatEnv, isT4, installedCpp } = require("./runtime")

module.exports = async (kernel) => {
  const cpp = installedCpp()
  const windows = kernel.platform === "win32"
  const program = windows ? "bin\\acemusic.exe" : "./bin/acemusic"
  let command = windows && !cpp
    ? "powershell -NoProfile -ExecutionPolicy Bypass -File ../start-windows.ps1"
    : program + " serve" + (cpp ? " --backend cpp" : "")
  if (!cpp && isT4(kernel)) {
    command = "python ../start-t4.py"
  }
  const cppEnv = (base, folder) => ({
    ...base,
    ACEMUSIC_PYTHON: path.join(__dirname, folder, windows ? "env/Scripts/python.exe" : "env/bin/python"),
    ACEMUSIC_CPP_DIR: path.join(__dirname, folder, "cpp")
  })
  const server = (folder, variables, message) => ({
    path: folder,
    env: variables,
    message,
    on: [{
      // The duplicate-service error includes the other service's URL.
      event: "/An ACE Music service is already running/i",
      break: true
    }, {
      event: "/(http:\\/\\/[0-9.:]+)/",
      done: true
    }]
  })
  const options = []
  function option(mode, params) {
    options.push({
      when: `{{args && args.compat === '${mode}'}}`,
      method: "shell.run",
      params,
      next: "ready"
    })
  }
  if (windows && !cpp && kernel.gpu === "nvidia") {
    option("low-memory", server("app", env, command + " -LowMemory"))
  }
  const fallback = kernel.vram > 0 && kernel.vram < 8 ? " --audio-device CPU" : " --staged"
  if (cpp) {
    option("memory", server("app", cppEnv(env, "app"), command + fallback))
  }
  if (fs.existsSync(path.join(__dirname, "app/compat/installed"))) {
    const compatCommand = program + " serve --backend cpp --out ../../data/acemusic/outputs" + fallback
    option("cpp", server("app/compat", cppEnv(compatEnv, "app/compat"), compatCommand))
  }
  return {
    daemon: true,
    run: [...options, {
      method: "shell.run",
      params: server("app", cpp ? cppEnv(env, "app") : env, command)
    }, {
      id: "ready",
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
