// Set ACE_COMPARE_WITH=57bcc5c to replay the previous launcher, or 1d2443b for pre-compatibility defaults.
const { test, after } = require("node:test")
const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const { runInNewContext } = require("node:vm")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ace-launcher-"))
after(() => fs.rmSync(tmp, { recursive: true, force: true }))
function fixture(revision, folder = revision ? "before" : "after") {
  const root = path.join(tmp, folder)
  fs.mkdirSync(path.join(root, "app"), { recursive: true })
  for (const file of ["install.js", "runtime.js", "start.js", "pinokio.js", "pinokio.json"]) {
    const body = revision ? execFileSync("git", ["show", revision + ":" + file], { cwd: path.join(__dirname, "..") })
      : fs.readFileSync(path.join(__dirname, "..", file))
    fs.writeFileSync(path.join(root, file), body)
  }
  const info = { exists: name => fs.existsSync(path.join(root, name)), running: () => false }
  const menu = require(path.join(root, "pinokio.js")).menu
  return {
    root, menu: (kernel, state) => menu(kernel, { ...info, ...state }),
    start: require(path.join(root, "start.js")), install: require(path.join(root, "install.js")),
    mark(kernel, marker, folder = "app") {
      const dir = path.join(root, folder)
      fs.mkdirSync(path.join(dir, "bin"), { recursive: true })
      fs.writeFileSync(path.join(dir, "bin", kernel.platform === "win32" ? "acemusic.exe" : "acemusic"), "")
      fs.writeFileSync(path.join(dir, "installed"), marker)
    }
  }
}
const current = fixture()
const compare = process.env.ACE_COMPARE_WITH
const before = compare && fixture(compare)
const defaultsOnly = before && !require(path.join(before.root, "runtime.js")).compatibility
const comparableMenu = menu => defaultsOnly ? menu.filter(item => !item.params?.compat) : menu
const nvidia = (platform, model, gpu_target, vram) => ({
  platform, arch: "x64", gpu: "nvidia", gpus: [{ model }], gpu_target, vram
})

// Remove only explicitly gated opt-in steps and the readiness jump label.
function defaults(script) {
  const run = script.run.filter(step => !/^\{\{args && args\.compat === '[a-z-]+'\}\}$/.test(step.when))
  return { ...script, run: run.map(step => {
    if (step.id !== "ready") return step
    const { id, ...body } = step
    return body
  }) }
}
function option(script, name) {
  const step = script.run.find(step => step.when === "{{args && args.compat === '" + name + "'}}")
  assert.ok(step, name)
  return step
}

const cases = [
  [nvidia("win32", "GTX 1070", "sm_61", 8), "native", "vulkan"],
  [nvidia("linux", "RTX 2080 Ti", "sm_75", 11), "native", "vulkan"],
  [nvidia("linux", "GeForce RTX 2080Ti", null, 11), "native", "vulkan"],
  [nvidia("win32", "GTX 1660", null, 6), "native", "cpu"],
  [{ platform: "win32", arch: "x64", gpu: "amd", vram: 4 }, "vulkan", "cpu"],
  [{ platform: "linux", arch: "x64", gpu: "intel", vram: 8 }, "vulkan", "vulkan"],
  [{ platform: "linux", arch: "x64", gpu: "amd", vram: 16 }, "vulkan", "vulkan"],
  [{ platform: "linux", arch: "arm64", gpu: "none", vram: 0 }, "cpu"],
  [nvidia("linux", "Tesla T4", "sm_75", 16), "native"],
  [nvidia("linux", "NVIDIA RTX 2000 Ada", null, 16), "native"],
  [nvidia("win32", "GeForce RTX 2050", null, 4), "native"],
  [nvidia("win32", "RTX 4060", "sm_89", 8), "native"],
  [nvidia("win32", "RTX A4500", "sm_86", 20), "native"],
  [nvidia("linux", "RTX 5090", "sm_120", 32), "native"],
  [{ platform: "darwin", arch: "arm64", gpu: "apple" }, "native"]
]

test("fresh, interrupted and recovered installs preserve the original menu actions", async () => {
  const kernel = cases[0][0]
  const partial = ["app", "app/bin/acemusic.exe", "app/runtime"]
  const recovered = [...partial, "data/config/acemusic/settings.json",
    "data/acemusic/models/dit/weights.safetensors", "data/acemusic/models/decoder/weights.safetensors",
    "data/acemusic/models/lm-int8/model.safetensors"]
  for (const paths of [[], partial, recovered]) {
    const state = { exists: name => paths.includes(name) }
    const menu = await current.menu(kernel, state)
    assert.deepEqual(menu.filter(item => item.default).map(item => item.text),
      [paths === recovered ? "Start" : "Install"])
    assert.ok(menu.some(item => item.href === "install.js" && item.params?.compat === "cpp" && item.confirm))
    if (before) assert.deepEqual(comparableMenu(menu), await before.menu(kernel, state))
  }
})

test("running actions, warmup and ready URL retain the original menu", async () => {
  const kernel = cases[1][0]
  const url = "http://127.0.0.1:23765"
  for (const [action, ready] of [["install.js"], ["update.js"], ["reset.js"], ["start.js"], ["start.js", true]]) {
    const state = { running: name => name === action, local: () => ready && { url } }
    const menu = await current.menu(kernel, state)
    assert.deepEqual(menu.filter(item => item.default).map(item => item.href), [ready ? url : action])
    if (before) assert.deepEqual(menu, await before.menu(kernel, state))
  }
})

for (const [kernel, standard, alternative] of cases) {
  test(kernel.platform + " " + (kernel.gpus?.[0].model || kernel.gpu), async () => {
    const cpp = standard !== "native"
    const marker = cpp ? "cpp" : "native"
    current.mark(kernel, marker)
    const setup = await current.install(kernel)
    const start = await current.start(kernel)
    const menu = await current.menu(kernel)
    assert.equal(menu[0].href, "start.js")
    assert.equal(menu.filter(item => item.default).length, 1)
    assert.ok(defaults(setup).run.at(-1).params.message.includes(cpp ? "setup-cpp.py " + standard : "install."))
    const normal = defaults(start).run
    assert.equal(normal[0].params.path, "app")
    assert.doesNotMatch(normal[0].params.message, /--staged|--audio-device|-LowMemory/)
    assert.equal(normal[2].params.url, "{{input.event[1]}}")
    if (before) {
      before.mark(kernel, marker)
      assert.deepEqual(defaultsOnly ? defaults(setup) : setup, await before.install(kernel))
      const expected = JSON.stringify(await before.start(kernel)).replaceAll(
        JSON.stringify(before.root).slice(1,-1), JSON.stringify(current.root).slice(1,-1))
      assert.deepEqual(defaultsOnly ? defaults(start) : start, JSON.parse(expected))
      assert.deepEqual(comparableMenu(menu), await before.menu(kernel))
    }
    const low = menu.some(item => item.params?.compat === "low-memory")
    assert.equal(low, kernel.platform === "win32" && !alternative && kernel.vram === 8)
    if (low) assert.match(option(start, "low-memory").params.message, /start-windows.ps1 -LowMemory$/)
    if (alternative) {
      const step = option(setup, "cpp")
      assert.equal(step.next, null)
      assert.equal(step.params.path, "app/compat")
      assert.ok(step.params.message.includes("setup-cpp.py " + alternative + " --compat"))
      if (cpp) {
        assert.match(option(start, "memory").params.message, alternative === "cpu" ? /--audio-device CPU$/ : /--staged$/)
      } else {
        assert.match(menu.find(item => item.params?.compat === "cpp").confirm, /GGUF/)
      }
    }
  })
}

test("side-by-side install leaves the original Start selected", async () => {
  const kernel = cases[1][0]
  current.mark(kernel, "native")
  const original = defaults(await current.start(kernel))
  current.mark(kernel, "cpp", "app/compat")
  const menu = await current.menu(kernel)
  assert.equal(menu[0].default, true)
  assert.equal(menu[0].params, undefined)
  const alternate = menu.find(item => item.href === "start.js" && item.params?.compat === "cpp")
  const script = await current.start(kernel)
  assert.deepEqual(defaults(script), original)
  const step = option(script, alternate.params.compat)
  assert.equal(step.next, "ready")
  assert.equal(step.params.path, "app/compat")
  assert.match(step.params.message, /serve --backend cpp .*--staged$/)
  assert.equal(step.params.env.ACEMUSIC_CPP_DIR, path.join(current.root, "app/compat/cpp"))
  assert.match(step.params.env.XDG_CONFIG_HOME, /app\/compat\/config/)
  assert.match(menu.find(item => item.href === "reset.js").confirm, /compatibility settings/)

  const standalone = await current.menu(kernel, { exists: name => name.startsWith("app/compat") })
  assert.deepEqual(standalone.filter(item => item.default).map(item => item.params.compat), ["cpp"])
  assert.ok(standalone.some(item => item.text === "Install" && !item.default))
})

test("an unrelated sibling acemusic directory selects the installed runtime only while present", async () => {
  const app = fixture(null, "collision/ace")
  const kernel = { platform: "darwin", arch: "arm64", gpu: "apple" }
  app.mark(kernel, "native")
  const original = await app.start(kernel)
  const sibling = path.join(app.root, "../acemusic")
  fs.mkdirSync(sibling)
  const [setup, read, serve, ready, publish] = (await app.start(kernel)).run
  assert.equal(setup.params.message, "./bin/acemusic setup --quiet --json > runtime/launcher-python.json")
  assert.equal(setup.params.env.ACEMUSIC_RUNTIME_DIR, original.run[0].params.env.ACEMUSIC_RUNTIME_DIR)
  assert.equal(read.when, setup.when)
  assert.equal(read.method, "json.get")
  assert.equal(read.params.aceSetup, "app/runtime/launcher-python.json")
  const evaluate = (template, envs = {}, args = {}, local = {}) =>
    runInNewContext(template.slice(2, -2), { envs, args, local })
  const custom = { ACEMUSIC_PYTHON: "/my python/bin/python" }
  const python = serve.params.env.ACEMUSIC_PYTHON
  assert.equal(evaluate(setup.when), true)
  assert.equal(evaluate(setup.when, custom), false)
  assert.equal(evaluate(setup.when, {}, { compat: "cpp" }), false)
  assert.equal(evaluate(python, custom), custom.ACEMUSIC_PYTHON)
  assert.equal(evaluate(python, {}, {}, { aceSetup: { python: "/installed/python" } }), "/installed/python")
  assert.equal(serve.params.message, "./bin/acemusic serve --out ../data/acemusic/outputs")
  assert.deepEqual([ready, publish], original.run.slice(1))
  const settings = path.join(app.root, "data/config/acemusic/settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  fs.writeFileSync(settings, JSON.stringify({ audio: "my library" }))
  assert.equal((await app.start(kernel)).run[2].params.message, "./bin/acemusic serve")
  fs.writeFileSync(settings, "{")
  assert.equal((await app.start(kernel)).run[2].params.message, serve.params.message)
  fs.rmdirSync(sibling)
  assert.deepEqual(await app.start(kernel), original)
  const source = path.join(app.root, "app/acemusic")
  fs.mkdirSync(source)
  fs.writeFileSync(path.join(source, "engine.py"), "")
  assert.deepEqual(await app.start(kernel), original)
})

test("a launcher named acemusic keeps the Windows, T4 and C++ launch commands", async () => {
  const app = fixture(null, "named/acemusic")
  const windows = nvidia("win32", "RTX 4060", "sm_89", 8)
  app.mark(windows, "native")
  const win = await app.start(windows)
  assert.match(win.run[0].params.message, /^bin\\acemusic\.exe setup /)
  assert.match(option(win, "low-memory").params.message, /start-windows.ps1 -LowMemory$/)
  assert.equal(option(win, "low-memory").params.env.ACEMUSIC_PYTHON, win.run[3].params.env.ACEMUSIC_PYTHON)
  const t4 = await app.start(nvidia("linux", "Tesla T4", "sm_75", 16))
  assert.equal(t4.run[2].params.message, "python ../start-t4.py")
  app.mark(windows, "cpp")
  const cpp = await app.start(windows)
  assert.ok(cpp.run.every(step => step.method !== "json.get" && !step.params.message?.includes(" setup ")))
  assert.equal(defaults(cpp).run[0].params.env.ACEMUSIC_PYTHON, path.join(app.root, "app/env/Scripts/python.exe"))
})

test("Linux NVIDIA starts link FlashInfer against Pinokio's CUDA driver stub", async () => {
  const bin = path.join(tmp, "pinokio's bin")
  const stubs = path.join(bin, "miniforge/lib/stubs")
  const withBin = kernel => ({ ...kernel, bin: { path: name => path.join(bin, name) } })
  const linux = withBin(nvidia("linux", "RTX 5090", "sm_120", 32))
  const flags = script => defaults(script).run[0].params.env.FLASHINFER_EXTRA_LDFLAGS
  current.mark(linux, "native")
  assert.equal(flags(await current.start(linux)), undefined)
  fs.mkdirSync(stubs, { recursive: true })
  fs.writeFileSync(path.join(stubs, "libcuda.so"), "")
  assert.equal(flags(await current.start(linux)), "'-L" + stubs.replace("'", "'\\''") + "'")
  const windows = withBin(nvidia("win32", "RTX 5090", "sm_120", 32))
  current.mark(windows, "native")
  assert.equal(flags(await current.start(windows)), undefined)
  current.mark(linux, "cpp")
  assert.equal(flags(await current.start(linux)), undefined)
})

test("missing kernel.gpu does not downgrade an NVIDIA/native install to CPU cpp", async () => {
  const app = fixture(null, "nvidia-fallback")
  const byModel = await app.install({ platform: "win32", arch: "x64", gpus: [{ model: "NVIDIA GeForce RTX 5070 Ti" }] })
  assert.ok(byModel.run.at(-1).params.message.includes("install.ps1"))
  app.mark({ platform: "linux" }, "native")
  const preserved = await app.install({ platform: "linux", arch: "x64" })
  assert.ok(preserved.run.at(-1).params.message.includes("install.sh"))
})
