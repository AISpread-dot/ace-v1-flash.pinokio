// node --test. Set ACE_COMPARE_WITH=1d2443b to also replay the previous launcher.
const { test, after } = require("node:test")
const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ace-launcher-"))
after(() => fs.rmSync(tmp, { recursive: true, force: true }))
function fixture(revision) {
  const root = path.join(tmp, revision ? "before" : "after")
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
    if (before) assert.deepEqual(menu.filter(item => !item.params?.compat), await before.menu(kernel, state))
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
      assert.deepEqual(defaults(setup), await before.install(kernel))
      const expected = JSON.stringify(await before.start(kernel)).replaceAll(
        JSON.stringify(before.root).slice(1,-1), JSON.stringify(current.root).slice(1,-1))
      assert.deepEqual(defaults(start), JSON.parse(expected))
      assert.deepEqual(menu.filter(item => !item.params?.compat), await before.menu(kernel))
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
