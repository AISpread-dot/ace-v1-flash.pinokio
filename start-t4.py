"""Select FP16 workers for Tesla T4 without modifying the managed ACE installation."""

import json
import os
from pathlib import Path
import subprocess
import sys


def launch():
    ace = "./bin/acemusic"
    args = [ace, "serve"]
    if os.environ.get("ACEMUSIC_AUTO_CONFIG") != "0":
        settings = Path(os.environ["XDG_CONFIG_HOME"], "acemusic", "settings.json")
        saved = json.loads(settings.read_text()) if settings.exists() else {}
        models = Path(saved.get("models") or Path(os.environ["XDG_DATA_HOME"], "acemusic/models"))
        lm = models / "lm-int8"
        if (lm / "model.safetensors").is_file() and (saved.get("launch") or {}).get("mode") not in ("manual", "off"):
            print("Tesla T4 detected. Using nano-vLLM with INT8 weights and FP16 compute.", flush=True)
            setup = subprocess.check_output([ace, "setup", "--quiet", "--json"])
            worker = [json.loads(setup)["python"], str(Path(__file__).resolve())]
            commands = Path("t4-workers.json")
            commands.write_text(json.dumps({
                "lm": worker + ["lm", "--checkpoint", str(lm), "--dtype", "float16"],
                "audio": worker + ["audio", "--dit", str(models / "dit"), "--decoder", str(models / "decoder")],
            }))
            args.extend(["--backend", "pytorch", "--lm-backend", "nanovllm", "--target", str(lm),
                         "--commands", str(commands)])
    os.execv(ace, args)


def language_worker():
    # The default Triton attention kernel explicitly casts its result to BF16.
    os.environ["ACEMUSIC_NANOVLLM_DECODE_ATTN"] = "sdpa"
    from acemusic.backend.pytorch import lm_nanovllm
    from acemusic.backend.pytorch.nanovllm import gdn, quant

    # Use Torch prefill on Turing. Packed projections infer output dtype from their scales.
    gdn._CHUNK = gdn._RECURRENT = None
    adopt = quant.adopt

    def adopt_fp16(model, tensors, scheme):
        for group in tensors.values():
            group["weight_scale"] = group["weight_scale"].half()
        return adopt(model, tensors, scheme)

    quant.adopt = adopt_fp16
    lm_nanovllm.main()


def audio_worker():
    os.environ["ACEMUSIC_ENCODER_BITS"] = "0"
    from acemusic.backend.pytorch import dit, worker

    class T4DiT(dit.AceMusicFlashDiT):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.model.half()
            # The lyrics encoder overflows FP16 before its final normalization.
            for embedding, tower in self.encoders.values():
                embedding.float()
                tower.float()

        def _conditions(self, condition):
            hidden, hits = super()._conditions(condition)
            return [value.half() for value in hidden], hits

    dit.AceMusicFlashDiT = T4DiT
    worker.main()


if __name__ == "__main__":
    if len(sys.argv) == 1:
        launch()
    else:
        {"audio": audio_worker, "lm": language_worker}[sys.argv.pop(1)]()
