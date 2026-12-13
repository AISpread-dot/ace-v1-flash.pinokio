const fs = require("fs")
const path = require("path")
const { env, compatEnv, isT4, installedCpp } = require("./runtime")

// ACE treats any ancestor containing an acemusic directory as a source checkout.
function hasNameCollision(dir) {
  const candidate = path.join(dir, "acemusic")
  if (fs.existsSync(candidate) && fs.statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) {
    return !fs.existsSync(path.join(candidate, "engine.py"))
  }
  const parent = path.dirname(dir)
  return parent !== dir && hasNameCollision(parent)
}

function hasCustomLibrary() {
  try {
    const settings = path.join(__dirname, "data/config/acemusic/settings.json")
    return Boolean(JSON.parse(fs.readFileSync(settings, "utf8"))?.audio)
  } catch {
    // ACE uses the default library for missing or unreadable settings.
    return false
  }
}

// FlashInfer links its JIT kernels with -L$CUDA_HOME/lib64/stubs, but Pinokio's
// conda CUDA keeps the libcuda.so stub in lib/stubs, so linking fails with -lcuda.
function cudaStubs(kernel) {
  if (kernel.platform !== "linux" || kernel.gpu !== "nvidia" || !kernel.bin?.path) return {}
  const stubs = kernel.bin.path("miniforge/lib/stubs")
  if (!fs.existsSync(path.join(stubs, "libcuda.so"))) return {}
  return { FLASHINFER_EXTRA_LDFLAGS: "'-L" + stubs.replace(/'/g, "'\\''") + "'" }
}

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
  let nativeEnv = env
  if (!cpp && hasNameCollision(path.join(__dirname, "app"))) {
    // Ask the installed binary which runtime matches it, even after an update.
    const when = "{{!envs.ACEMUSIC_PYTHON && (!args || args.compat !== 'cpp')}}"
    options.push({
      when,
      method: "shell.run",
      params: { path: "app", env, message: program + " setup --quiet --json > runtime/launcher-python.json" }
    }, {
      when,
      method: "json.get",
      params: { aceSetup: "app/runtime/launcher-python.json" }
    })
    nativeEnv = { ...env, ACEMUSIC_PYTHON: "{{envs.ACEMUSIC_PYTHON || local.aceSetup.python}}" }
    // The same checkout heuristic redirects the default library to the ancestor.
    if (command === program + " serve" && !hasCustomLibrary()) {
      command += " --out ../data/acemusic/outputs"
    }
  }
  if (!cpp) nativeEnv = { ...nativeEnv, ...cudaStubs(kernel) }
  function option(mode, params) {
    options.push({
      when: `{{args && args.compat === '${mode}'}}`,
      method: "shell.run",
      params,
      next: "ready"
    })
  }
  if (windows && !cpp && kernel.gpu === "nvidia") {
    option("low-memory", server("app", nativeEnv, command + " -LowMemory"))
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
      params: server("app", cpp ? cppEnv(env, "app") : nativeEnv, command)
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
