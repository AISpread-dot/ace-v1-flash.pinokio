const { setTimeout: sleep } = require("node:timers/promises")

async function waitReady() {
  const url = process.env.ACE_STARTUP_URL
  const deadline = Date.now() + 30 * 60 * 1000
  let failures = 0
  let previous
  while (Date.now() < deadline) {
    let info
    try {
      const response = await fetch(url + "/api/info", { signal: AbortSignal.timeout(5000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      info = await response.json()
      failures = 0
    } catch (error) {
      if (++failures >= 15) throw error
      await sleep(1000)
      continue
    }
    if (info.readiness === "ready") {
      console.log(url)
      return
    }
    if (info.readiness === "failed") throw new Error("Check the model logs above.")
    if (info.readiness !== previous) {
      console.log("Waiting for ACE Music models (" + info.readiness + ")…")
      previous = info.readiness
    }
    await sleep(1000)
  }
  throw new Error("Model warmup exceeded 30 minutes.")
}

waitReady().catch(error => {
  console.error("ACE Music startup failed — " + error.message)
  process.exitCode = 1
})
