# ACE Music V1 Flash for Pinokio

[![Install with Pinokio](https://badges.pinokio.co/install.svg)](https://pinokio.co/resolve?url=https://github.com/cocktailpeanut/ace-v1-flash.pinokio)

Generate a song on your computer from a description and optional lyrics. The web UI lets you play the result, edit the score, make a cover and export audio. [ACE Music V1 Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash)

## Make your first song

1. Open this launcher in Pinokio and select **Install**. Allow about 13 GiB for the Apple silicon model download, plus space for Python and its packages. An interrupted model download resumes on the next install.
2. Select **Start**. Pinokio shows the terminal while the language and audio models warm up, then opens the web UI when ACE Music reports **Ready**.
3. In **Compose**, describe the music. For example, try *Felt piano and brushed drums, slow waltz, instrumental*. Add lyrics if you want vocals. For the shortest time to a finished clip, turn off **Streaming** before selecting **Generate**. Leave it on to hear the first part sooner. The song appears in the library.

## Hardware

Tested on an Apple M1 Max, a Windows RTX A4500 and a Linux Tesla T4 on Colab. AMD, Intel and CPU-only configurations have not been tested with this launcher.

| Machine | What Install prepares |
| --- | --- |
| Apple silicon Mac | The official MLX runtime and its draft model |
| Windows x64 with NVIDIA | CUDA with nano-vLLM INT4 when ACE recommends INT8 without staging or low-memory mode. Install adds about 2 GB for INT4. Manual settings, prepared drafters and other GPU tiers keep ACE's own selection. |
| Linux x64 with one Tesla T4 | In automatic mode with the installed INT8 model, nano-vLLM uses FP16 compute. The text encoders use FP32 to prevent overflow. |
| Other Linux x64 systems with NVIDIA | ACE's automatic CUDA configuration with vLLM |
| Windows or Linux x64 with AMD or Intel graphics detected by Pinokio | Upstream Vulkan workers and a locally converted 4-bit language model. If the driver cannot load Vulkan, Install selects CPU workers. |
| Other Windows or Linux x64 systems | Upstream CPU workers and the same 4-bit model |
| Linux ARM64 | Upstream CPU workers and a native service built from the matching release |

The x64 C++ workers require AVX2, BMI2, FMA and F16C. Their Linux builds target Ubuntu 24.04 for Vulkan and 22.04 for CPU. For the C++ path, budget extra disk space for the original weights, converted weights and temporary conversion files. [Upstream backend requirements](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/main/acemusic/backend/README.md)

On Colab, ACE Music 0.1.0 requests BF16 from vLLM, which the Tesla T4 cannot run. The launcher uses custom workers for this card without changing the installed package or weights. Leave launch settings on automatic. The first T4 warmup took about eight minutes in testing, including GPU kernel compilation.

## Generation speed

These are single runs with ACE Music 0.1.0 after warmup. Each used the same instrumental prompt, seed 29, ABC disabled and Streaming off. Times measure seconds to a complete song, including audio decoding. Different precisions can produce different music and slightly different lengths.

| Machine | Language model and audio backend | 32 s request | 90 s request |
| --- | --- | ---: | ---: |
| M1 Max | MLX 4-bit with draft model and MLX audio | 32.2 | — |
| M1 Max | llama.cpp Q4 with MLX audio | 70.4 | — |
| M1 Max | llama.cpp Q4 with C++ Metal audio | 91.3 | — |
| Windows RTX A4500 | vLLM INT8 with PyTorch CUDA audio | 17.8 | — |
| Windows RTX A4500 | llama.cpp Q4 Vulkan with PyTorch CUDA audio | 12.9 | 31.0 |
| Windows RTX A4500 | nano-vLLM INT8 with PyTorch CUDA audio | 14.3 | 30.7 |
| Windows RTX A4500 | nano-vLLM INT4 with PyTorch CUDA audio | 12.7 | 28.0 |

Streaming on the M1 Max delivered first audio in 24.4 seconds but took 48.2 seconds to finish the 32-second clip. The original MLX service stayed loaded during the Mac alternatives. Results on other hardware may differ.

## Updates and storage

Stop the running service using Pinokio’s terminal controls to see these actions.

- **Update Launcher** pulls the latest launcher files from Git. It leaves the app, Python environment and models alone.
- **Update ACE Music** runs the upstream installer. It checks existing model files and downloads missing or changed weights. Large files can take time to verify before progress appears.
- **Reset** removes the installed program, runtime and default model downloads. It preserves the default song library in `data/acemusic/outputs` and preferences in `data/config/acemusic`.

If an older update stopped during model verification, the launcher can recognize an existing native installation in the default location. Try **Start**. If weights are missing, use **Install** or **Update ACE Music** to resume the download.

### Optional compatibility modes

If **Start** already works, keep using it. **Update Launcher** adds the following choices on supported machines without switching backends or replacing your installation. Stop the service before choosing another mode.

- **GTX 1070 or RTX 2080 Ti with CUDA or vLLM errors** — Choose **Install Vulkan compatibility mode**, then **Start C++ compatibility mode**. This bypasses CUDA and vLLM. The installer tries CPU workers if the Vulkan probe fails.
- **Radeon with 4 GB or another supported card below 8 GB** — If you already have C++ workers, try **Start with CPU audio**. For an incomplete installation or a Vulkan failure, choose **Install CPU compatibility mode**, then **Start C++ compatibility mode**. CPU generation can be slow. If setup stops after creating the Python environment, check the last stage and error in `logs/api/install.js/latest`.
- **Windows NVIDIA with 8 GB and CUDA memory errors** — Choose **Start in 8 GB mode**. For ACE's automatic, unstaged 8 GB low-memory plan, this unloads the language model before audio and raises the default audio limit to 6.5 GiB. Manual settings, custom drafters and explicit memory limits take precedence.

**Start staged** on existing C++ installations and the Vulkan compatibility mode also run language and audio sequentially. This can delay playback and limits generation to one song at a time.

Installing a compatibility mode creates a separate program, Python environment, settings and model directory under `app/compat`. It copies available full-precision weights, downloads missing files and needs extra space for GGUF conversion. Both installations use the default song library in `data/acemusic/outputs`. **Reset** also removes `app/compat`, including its settings.

## HTTP API

Start ACE Music and wait for **Ready**. Copy the URL from **Open Web UI**, or set it in your terminal from Pinokio. These examples use the current port.

```sh
export ACE_URL="$(pterm status ace-v1-flash.pinokio | python3 -c 'import json,sys; print(json.load(sys.stdin)["ready_url"])')"
```

In PowerShell use `$env:ACE_URL = (pterm status ace-v1-flash.pinokio | ConvertFrom-Json).ready_url`. If you renamed the launcher folder, substitute its name in the status command.

| Request | Result |
| --- | --- |
| `GET /api/info` | Model readiness and active backend |
| `POST /api/sessions` | Starts a song and returns its ID. Supply a `caption`, with optional `lyrics`, `duration` in seconds and `seed`. |
| `GET /api/sessions/{id}` | Read the song’s status |
| `GET /api/sessions/{id}/flac` | Download audio. Use `/wav` or `/mp3` for other formats. |

### cURL

```sh
curl -fsS "$ACE_URL/api/sessions" -H 'Content-Type: application/json' \
  -d '{"caption":"Felt piano and brushes","duration":15,"seed":7,"streaming":false}'

# Set ID to the id in the response. Repeat the status request until it says complete.
curl -fsS "$ACE_URL/api/sessions/$ID"
curl -fS "$ACE_URL/api/sessions/$ID/flac" -o piano.flac
```

### JavaScript (Node.js 18+)

```js
import { writeFile } from "node:fs/promises"
import { setTimeout as sleep } from "node:timers/promises"

const base = process.env.ACE_URL
async function request(path, options) {
  const response = await fetch(base + path, options)
  if (!response.ok) throw new Error(await response.text())
  return response
}

const submission = await request("/api/sessions", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ caption: "Felt piano and brushes", duration: 15, seed: 7, streaming: false })
})
const song = await submission.json()
const path = `/api/sessions/${song.id}`
let status = song.status
while (status === "running" || status === "queued") {
  await sleep(2000)
  const response = await request(path)
  status = (await response.json()).status
}
if (status !== "complete") throw new Error(`Song ended with status ${status}`)
const audio = await request(path + "/flac")
await writeFile("piano.flac", new Uint8Array(await audio.arrayBuffer()))
```

### Python (standard library)

```python
import json
import os
import time
from pathlib import Path
from urllib.request import Request, urlopen

base = os.environ["ACE_URL"]
payload = json.dumps({"caption": "Felt piano and brushes", "duration": 15, "seed": 7, "streaming": False}).encode()
with urlopen(Request(base + "/api/sessions", data=payload,
                     headers={"Content-Type": "application/json"})) as response:
    song = json.load(response)
url = f"{base}/api/sessions/{song['id']}"
while song["status"] in {"queued", "running"}:
    time.sleep(2)
    with urlopen(url) as response:
        song = json.load(response)
if song["status"] != "complete":
    raise RuntimeError(song["status"])
with urlopen(url + "/flac") as audio:
    Path("piano.flac").write_bytes(audio.read())
```

For streaming events, retakes, scores and library operations, see the [upstream HTTP API reference](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/main/docs/API.md).

The launcher uses the [ACE GitHub avatar](https://avatars.githubusercontent.com/u/209436471?s=200&v=4). Upstream source and model weights have separate licenses. [Source license](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE) · [Model license](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE)
