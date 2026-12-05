#!/usr/bin/env python3
"""higgs_project OCR worker.

Spawned by the Tauri backend. Talks JSON lines on stdout, takes one JSON
config line on stdin, and accepts control lines ("pause" / "resume" /
"cancel") on stdin at any time.

Modes:
  ocr_worker.py scan   -> {"type":"entries","entries":[...]}
  ocr_worker.py run    -> stream of log/progress/file events, then done/error

Inference follows the GrimOCR-01 model card (Transformers 5.19 path,
Qwen3_5ForConditionalGeneration, bf16 on CUDA).
"""

import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import zlib
from pathlib import Path

SUPPORTED = {"pdf", "png", "jpg", "jpeg", "tif", "tiff", "bmp", "webp"}


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class Controls:
    def __init__(self):
        self.paused = False
        self.cancelled = False
        self._cv = threading.Condition()
        threading.Thread(target=self._read_stdin, daemon=True).start()

    def _read_stdin(self):
        for line in sys.stdin:
            cmd = line.strip().lower()
            with self._cv:
                if cmd == "pause":
                    self.paused = True
                elif cmd == "resume":
                    self.paused = False
                    self._cv.notify_all()
                elif cmd == "cancel":
                    self.cancelled = True
                    self.paused = False
                    self._cv.notify_all()
            if cmd == "cancel":
                break

    def gate(self):
        """Block while paused; return True if cancelled."""
        with self._cv:
            while self.paused and not self.cancelled:
                self._cv.wait(timeout=0.5)
            return self.cancelled


def pdf_page_count(path):
    try:
        out = subprocess.run(
            ["pdfinfo", path], capture_output=True, text=True, timeout=20
        )
        for line in out.stdout.splitlines():
            if line.startswith("Pages:"):
                return int(line.split(":", 1)[1].strip())
    except Exception:
        pass
    return 1


def scan(config):
    entries = []

    def add_file(path):
        ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
        if ext not in SUPPORTED:
            return
        name = os.path.basename(path)
        pages = pdf_page_count(path) if ext == "pdf" else 1
        entries.append(
            {
                "path": os.path.abspath(path),
                "name": name,
                "sizeKb": max(1, round(os.path.getsize(path) / 1024)),
                "pages": pages,
            }
        )

    for raw in config.get("paths", []):
        p = os.path.abspath(os.path.expanduser(raw))
        if os.path.isdir(p):
            for root, _dirs, files in os.walk(p):
                for f in sorted(files):
                    add_file(os.path.join(root, f))
                    if len(entries) >= 999:
                        emit({"type": "warn_cap"})
                        return entries
        elif os.path.isfile(p):
            add_file(p)
    return entries


def rasterize_pdf(path, dpi, workdir):
    prefix = os.path.join(workdir, "page")
    subprocess.run(
        ["pdftoppm", "-png", "-r", str(dpi), path, prefix],
        check=True,
        timeout=300,
    )
    pages = []
    for f in sorted(os.listdir(workdir)):
        if f.startswith("page") and f.endswith(".png"):
            pages.append(os.path.join(workdir, f))
    return pages


MODELING_MODULE = "transformers.models.qwen3_5.modeling_qwen3_5"

# ---- --demo mode: real model load, simulated inference (~2 s per page) ----

_DEMO_SECTIONS = [
    "Overview", "Methodology", "Field Results", "Quality Assurance",
    "Risk Assessment", "Findings", "Recommendations", "Observations",
]
_DEMO_SENTENCES = [
    "Results were cross-checked against the reference dataset and remained within tolerance.",
    "Two independent reviewers validated every transcribed field before sign-off.",
    "The recorded variance stayed below the agreed threshold for the full period.",
    "Sampling covered all districts with stratified coverage of peripheral plots.",
    "Instrument drift was corrected using the calibration values from the previous cycle.",
    "No structural anomalies were observed in the inspected sections.",
    "Follow-up measurements are scheduled for the next reporting cycle.",
    "Aggregated values reconcile with the ledger to within rounding error.",
    "Coverage exceeded the contractual minimum for every sampled transect.",
    "Deviation analysis flags one outlier batch, quarantined pending review.",
]


def demo_markdown(name, page_no, page_total, rng):
    """Plausible per-page markdown for --demo runs (deterministic per file)."""
    stem = re.sub(r"[._\-]+", " ", name.rsplit(".", 1)[0]).strip().title()
    parts = []
    if page_no == 1:
        parts.append(f"# {stem}")
        parts.append("")
        parts.append(
            f"*Prepared by the {rng.choice(['Regional Operations', 'Field Survey Unit', 'Quality & Compliance', 'Analytics Division'])}"
            f" · Reporting period {rng.randint(1, 12):02d}/2026*"
        )
        parts.append("")
    section = rng.choice(_DEMO_SECTIONS)
    parts.append(f"## {section}" + ("" if page_no == 1 else " — continued"))
    parts.append("")
    i = rng.randrange(len(_DEMO_SENTENCES) - 1)
    parts.append(_DEMO_SENTENCES[i] + " " + _DEMO_SENTENCES[i + 1])
    parts.append("")
    if page_no == page_total or rng.random() < 0.45:
        parts.append("| District | Samples | Deviation |")
        parts.append("| --- | ---: | ---: |")
        for d in rng.sample(["Marneuli", "Gardabani", "Rustavi", "Bolnisi", "Dmanisi", "Tetritskaro"], 3):
            parts.append(f"| {d} | {rng.randint(8, 42)} | {rng.uniform(-2.5, 6.5):+.1f}% |")
        parts.append("")
    return "\n".join(parts)


def simulate_outcomes(pages_meta, controls):
    """--demo: hold ~2 s per page (pause/cancel aware), return [(text, tok)]."""
    outcomes = []
    for name, page_no, page_total in pages_meta:
        if controls.cancelled:
            outcomes.append(("", 0))
            continue
        rng = random.Random(zlib.crc32(name.encode()) ^ (page_no * 2654435761))
        hold = 0.0
        if rng.random() < 0.1:
            emit({
                "type": "log", "level": "warn",
                "text": f"low confidence on {name} — retrying page",
            })
            hold = 0.7
        tokens = rng.randint(280, 900)
        text = demo_markdown(name, page_no, page_total, rng)
        waited = 0.0
        target = max(0.0, 2.0 - hold)
        while waited < target and not controls.cancelled:
            controls.gate()
            step = min(0.1, target - waited)
            time.sleep(step)
            waited += step
        if hold and not controls.cancelled:
            emit({
                "type": "log", "level": "ok",
                "text": f"retry ok — conf {rng.uniform(0.82, 0.94):.2f}",
            })
        outcomes.append((text, tokens))
    return outcomes
VLLM_CHUNK = 16  # legacy default; superseded by per-run settings concurrency


def gpu_free_gb():
    """Free VRAM via nvidia-smi (NVML) — no CUDA context is initialized."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        return float(out.stdout.strip().splitlines()[0]) / 1024
    except Exception:
        return 0.0


def gpu_total_gb():
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        return float(out.stdout.strip().splitlines()[0]) / 1024
    except Exception:
        return 0.0


def maybe_reexec_vllm(mode, config):
    """Re-exec under the pinned vLLM venv when it exists and VRAM allows.

    The venv carries transformers 4.57.6 (not 5.19), so once we're inside it,
    vLLM is the only viable backend — hence the headroom check up front.
    """
    if mode != "run" or os.environ.get("HIGGS_USE_VLLM") == "1":
        return
    if os.environ.get("HIGGS_DISABLE_VLLM") == "1" or os.environ.get("HIGGS_FORCE_CPU") == "1":
        return
    settings = config.get("settings", {}) if isinstance(config, dict) else {}
    if settings.get("device") == "cpu" or settings.get("engine") is False:
        return
    env_py = os.environ.get("HIGGS_VLLM_PYTHON")
    if env_py:
        venv_py = Path(env_py)
    else:
        root = Path(__file__).resolve().parent.parent.parent
        venv_py = root / ".venv-vllm" / "bin" / "python"
    if not venv_python_exists(venv_py):
        return
    free = gpu_free_gb()
    if free < 6.0:  # vLLM pools a fixed fraction of VRAM; a busy desktop can't fit it
        emit({
            "type": "log", "level": "info",
            "text": f"GPU busy ({free:.1f} GB free) — vLLM engine skipped, using HF backend",
        })
        return
    os.environ["HIGGS_USE_VLLM"] = "1"
    os.environ.setdefault("VLLM_USE_FLASHINFER_SAMPLER", "0")
    os.execv(str(venv_py), [str(venv_py), __file__, "run", json.dumps(config)])


def venv_python_exists(venv_py):
    try:
        return venv_py.is_file()
    except Exception:
        return False


def run_vllm(config, controls):
    model_dir = config["model_dir"]
    files = config["files"]
    settings = config.get("settings", {})
    res = settings.get("res", "standard")
    hires = res != "light"
    try:
        chunk_size = max(1, min(16, int(settings.get("concurrency", 4))))
    except (TypeError, ValueError):
        chunk_size = 4
    pages_total = sum(f["pages"] for f in files)
    t0 = time.time()

    emit({
        "type": "log", "level": "sys",
        "text": f"higgs agent v0.2.0 (vLLM backend) — {len(files)} documents queued",
    })
    emit({"type": "log", "level": "info", "text": "starting vLLM engine (CUDA graphs, paged KV) …"})

    import vllm
    from vllm import LLM, SamplingParams
    from PIL import Image

    free = gpu_free_gb()
    total = gpu_total_gb()
    util = min(0.70, max(0.35, (free - 2.0) / total)) if total > 0 else 0.70
    try:
        llm = LLM(model=model_dir, gpu_memory_utilization=util, max_model_len=32768)
    except Exception as e:
        emit({"type": "error", "message": f"vLLM engine failed: {str(e).splitlines()[0][:160]}"})
        return

    prompt = Path(model_dir, "prompt.txt").read_text(encoding="utf-8")
    prompt_text = llm.get_tokenizer().apply_chat_template(
        [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt}]}],
        tokenize=False,
        add_generation_prompt=True,
        enable_thinking=False,
    )
    sampling = SamplingParams(
        max_tokens=16384, temperature=0.0, stop_token_ids=[248044, 248046]
    )

    load_s = time.time() - t0
    emit({
        "type": "log", "level": "ok",
        "text": f"vLLM ready in {load_s:.1f}s — pool {util:.0%} of {total:.1f} GB",
    })
    emit({"type": "model_ready", "seconds": round(load_s, 2)})

    res_area = {"light": 1024 * 1024, "standard": 1536 * 1536, "high": 2048 * 2048}
    max_pixels = res_area.get(res, 1536 * 1536)
    pages_done = 0
    results = []

    # ---- agentic pipeline ----
    # 1. all PDFs rasterize in background threads while the engine generates
    # 2. pages flow through one global cross-file queue (files never drain it)
    # 3. chunks of VLLM_PAGES keep the engine queue full end to end
    from concurrent.futures import ThreadPoolExecutor

    exe = ThreadPoolExecutor(max_workers=2)
    raster_futs = {}  # file_idx -> Future[list[image paths]]
    workdirs = []
    for fi, f in enumerate(files):
        if f["name"].lower().endswith(".pdf"):
            wd = tempfile.mkdtemp(prefix="higgs-pdf-")
            workdirs.append(wd)
            raster_futs[fi] = exe.submit(rasterize_pdf, f["path"], 150 if hires else 120, wd)

    file_pages = [max(1, f.get("pages", 1)) for f in files]
    pages_remaining = list(file_pages)
    page_seen = [0] * len(files)
    file_tokens = [0] * len(files)
    file_parts = [[] for _ in files]
    file_start = [0.0] * len(files)
    failed = [False] * len(files)
    results_emitted = 0

    queue = []  # (file_idx, image_path), FIFO in file order
    next_file = 0

    def fill_queue():
        """Extend the queue with the next file's pages (never blocks the GPU)."""
        nonlocal next_file
        while next_file < len(files) and len(queue) < chunk_size:
            fi = next_file
            if fi in raster_futs:
                fut = raster_futs[fi]
                if not fut.done() and queue:
                    return  # keep generating; rasterization catches up behind
                try:
                    pages = fut.result()
                except Exception as e:
                    failed[fi] = True
                    pages_remaining[fi] = 0
                    emit({
                        "type": "log", "level": "err",
                        "text": f"{files[fi]['name']} failed: {str(e).splitlines()[0][:140]}",
                    })
                    next_file += 1
                    continue
                file_pages[fi] = max(1, len(pages))
                pages_remaining[fi] = len(pages)
                queue.extend((fi, p) for p in pages)
            else:
                if not os.path.isfile(files[fi]["path"]):
                    failed[fi] = True
                    pages_remaining[fi] = 0
                    emit({
                        "type": "log", "level": "err",
                        "text": f"{files[fi]['name']} missing on disk (moved or deleted since scan) — skipped",
                    })
                    next_file += 1
                    continue
                queue.append((fi, files[fi]["path"]))
            next_file += 1

    def emit_finished_files():
        nonlocal results_emitted
        while results_emitted < len(files) and pages_remaining[results_emitted] == 0:
            fi = results_emitted
            parts = file_parts[fi]
            if parts and parts[-1] == "\n\n---\n\n":
                parts.pop()
            seconds = time.time() - (file_start[fi] or time.time())
            f = files[fi]
            note = " — no output (source unavailable)" if failed[fi] else ""
            result = {
                "file": {"path": f["path"], "name": f["name"], "sizeKb": f.get("sizeKb", 0), "pages": f.get("pages", 1)},
                "tokens": file_tokens[fi],
                "seconds": round(seconds, 2),
                "markdown": "".join(parts) + note,
            }
            results.append(result)
            emit({"type": "file", "result": result})
            emit({
                "type": "log", "level": "ok" if not failed[fi] else "err",
                "text": f"{f['name']} → markdown ({seconds:.1f}s, {file_tokens[fi]:,} tok){note}",
            })
            results_emitted += 1

    try:
        while pages_done < pages_total and not controls.cancelled:
            controls.gate()
            if controls.cancelled:
                break
            fill_queue()
            if not queue:
                if next_file >= len(files):
                    break  # every file drained or failed
                continue  # first file still rasterizing
            chunk = queue[:chunk_size]
            del queue[:chunk_size]

            now = time.time()
            labels = []
            pages_meta = []
            for fi, _ in chunk:
                if file_start[fi] == 0.0:
                    file_start[fi] = now
                page_seen[fi] += 1
                labels.append(
                    f"{files[fi]['name']} [{page_seen[fi]}/{file_pages[fi]}]"
                    if file_pages[fi] > 1 else files[fi]["name"]
                )
                pages_meta.append((files[fi]["name"], page_seen[fi], file_pages[fi]))
            emit({
                "type": "log", "level": "info",
                "text": f"pages {pages_done + 1}–{pages_done + len(chunk)}/{pages_total} — {', '.join(labels[:4])}"
                        + (f" +{len(labels) - 4} more" if len(labels) > 4 else ""),
            })

            gen_start = time.time()
            if os.environ.get("HIGGS_DEMO") == "1":
                outcomes = simulate_outcomes(pages_meta, controls)
            else:
                requests = [
                    {
                        "prompt": prompt_text,
                        "multi_modal_data": {"image": Image.open(p).convert("RGB")},
                        "mm_processor_kwargs": {
                            "images_kwargs": {
                                "min_pixels": 448 * 448,
                                "max_pixels": max_pixels,
                            }
                        },
                    }
                    for _, p in chunk
                ]
                outs = llm.generate(requests, sampling)
                outcomes = [
                    (o.outputs[0].text.strip(), len(o.outputs[0].token_ids))
                    for o in outs
                ]
            gen_time = time.time() - gen_start

            chunk_tokens = 0
            for (fi, _), (text, tok) in zip(chunk, outcomes):
                chunk_tokens += tok
                file_tokens[fi] += tok
                file_parts[fi].append(text)
                file_parts[fi].append("\n\n---\n\n")
                pages_remaining[fi] -= 1
                pages_done += 1
            rate = chunk_tokens / gen_time if gen_time > 0 else 0
            emit({
                "type": "log", "level": "ok",
                "text": f"batch of {len(chunk)} → {chunk_tokens} tok in {gen_time:.1f}s ({rate:.0f} tok/s)",
            })

            emit_finished_files()
            elapsed_total = time.time() - t0 - load_s
            eta = (elapsed_total / pages_done) * (pages_total - pages_done) if pages_done else 0
            emit({"type": "progress", "done": pages_done, "total": pages_total, "eta": eta, "rate": round(rate)})
    finally:
        exe.shutdown(wait=False)
        for wd in workdirs:
            shutil.rmtree(wd, ignore_errors=True)

    if controls.cancelled:
        emit({"type": "log", "level": "err", "text": "run cancelled by user"})
        emit({"type": "cancelled"})
        return

    total_s = time.time() - t0
    emit({"type": "log", "level": "sys", "text": f"run complete — {len(results)} documents in {total_s:.1f}s"})
    emit({"type": "done", "results": results, "elapsed": round(total_s, 2)})


def install_fla_stub():
    """Block the flash-linear-attention kernels for this process.

    transformers binds the Triton kernels at modeling-module import time and
    calls them unconditionally — they crash on CPU tensors. Swapping in a stub
    module makes the kernel decorators fall back to the pure-torch reference
    implementations, which is what CPU inference needs.
    """
    import importlib
    import types

    stub = types.ModuleType("fla")
    stub.__path__ = []

    def _blocked(name):
        raise RuntimeError("flash-linear-attention disabled (CPU run)")

    stub.__getattr__ = _blocked
    sys.modules["fla"] = stub

    modeling = importlib.import_module(MODELING_MODULE)
    if getattr(modeling, "_higgs_fla_stubbed", False):
        return
    modeling = importlib.reload(modeling)
    modeling._higgs_fla_stubbed = True


def run(config):
    controls = Controls()
    model_dir = config["model_dir"]
    files = config["files"]
    settings = config.get("settings", {})
    res = settings.get("res", "standard")
    hires = res != "light"  # raster DPI: 150 for standard/high, 120 for light

    pages_total = sum(f["pages"] for f in files)
    emit({"type": "log", "level": "sys", "text": f"higgs agent v0.2.0 — {len(files)} documents queued"})
    emit({"type": "log", "level": "info", "text": "loading GrimOCR-01 (0.85B, bf16) …"})
    t0 = time.time()

    # late imports — scan mode never pays for torch
    import torch
    from PIL import Image
    from pathlib import Path
    from transformers import AutoProcessor

    def load(device):
        import importlib

        modeling = importlib.import_module(MODELING_MODULE)
        model_cls = modeling.Qwen3_5ForConditionalGeneration
        dtype = "bfloat16" if device == "cuda" else "float32"
        return model_cls.from_pretrained(model_dir, dtype=dtype, device_map=device).eval()

    def cuda_free_gb():
        # via nvidia-smi (NVML) — unlike torch.cuda.mem_get_info this does NOT
        # initialize a CUDA context, which would pin ~150 MB of VRAM even on
        # CPU-only runs on a desktop that needs every megabyte
        try:
            out = subprocess.run(
                ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
                capture_output=True,
                text=True,
                timeout=10,
            )
            return float(out.stdout.strip().splitlines()[0]) / 1024
        except Exception:
            return 0.0

    model = None
    device = None
    # need headroom for weights (~1.7 GB) + activations; a busy desktop GPU
    # will OOM mid-generation, so require a comfortable margin up front
    cuda_ok = (
        torch.cuda.is_available()
        and os.environ.get("HIGGS_FORCE_CPU") != "1"
        and settings.get("device") != "cpu"
    )
    if not cuda_ok:
        forced = settings.get("device") == "cpu" or os.environ.get("HIGGS_FORCE_CPU") == "1"
        why = "CPU offload selected" if forced else "no CUDA device"
        emit({"type": "log", "level": "info", "text": f"{why} — using CPU"})
    else:
        free = cuda_free_gb()
        if free > 3.0:
            try:
                device = "cuda"
                model = load(device)
            except Exception as e:
                emit({
                    "type": "log", "level": "warn",
                    "text": f"GPU load failed ({str(e).splitlines()[0][:80]}) — falling back to CPU",
                })
                model = None
        else:
            emit({
                "type": "log", "level": "info",
                "text": f"GPU busy ({free:.1f} GB free — need 3.0 GB headroom) — using CPU",
            })
    if model is None:
        device = "cpu"
        emit({"type": "log", "level": "info", "text": "loading on CPU (fp32, reference kernels) …"})
        install_fla_stub()
        model = load(device)

    if device == "cuda" and os.environ.get("HIGGS_COMPILE") == "1":
        # optional decode speedup (experimental): static KV cache + CUDA graphs.
        # fla Triton kernels may graph-break; the benchmark below decides.
        emit({"type": "log", "level": "info", "text": "torch.compile enabled — first batch includes one-time compile …"})
        try:
            model.generation_config.cache_implementation = "static"
            model.forward = torch.compile(model.forward, mode="reduce-overhead", fullgraph=False)
        except Exception as e:
            emit({"type": "log", "level": "warn", "text": f"torch.compile unavailable: {str(e)[:120]}"})

    def switch_to_cpu():
        nonlocal model, device
        try:
            del model
            torch.cuda.empty_cache()
        except Exception:
            pass
        device = "cpu"
        emit({"type": "log", "level": "warn", "text": "GPU ran out mid-run — switching remaining pages to CPU"})
        install_fla_stub()
        model = load(device)

    try:
        processor = AutoProcessor.from_pretrained(model_dir)
    except Exception:
        # video processor (torchvision) unavailable — images-only fallback
        from transformers import AutoImageProcessor, AutoTokenizer
        from transformers.processing_utils import ProcessorMixin

        class _ImagesOnlyProcessor(ProcessorMixin):
            attributes = ["image_processor", "tokenizer"]
            image_processor_class = "AutoImageProcessor"
            tokenizer_class = "AutoTokenizer"

        processor = _ImagesOnlyProcessor.from_pretrained(model_dir)

    # 1536² is the TRAINING resolution — more prefill beyond it costs seconds
    # per page and drifts from what the model saw.
    res_area = {"light": 1024 * 1024, "standard": 1536 * 1536, "high": 2048 * 2048}
    longest = int(os.environ.get("HIGGS_LONGEST", str(res_area.get(res, 1536 * 1536))))
    processor.image_processor.size = {"longest_edge": longest, "shortest_edge": 448 * 448}
    # left padding so batched rows align for generation
    processor.tokenizer.padding_side = "left"
    try:
        BATCH = max(1, min(16, int(settings.get("concurrency", 4))))
    except (TypeError, ValueError):
        BATCH = 4

    prompt = Path(model_dir, "prompt.txt").read_text(encoding="utf-8")
    chat_text = processor.apply_chat_template(
        [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt}]}],
        tokenize=False,
        add_generation_prompt=True,
        enable_thinking=False,
    )

    load_s = time.time() - t0
    dtype_label = "bf16" if device == "cuda" else "fp32"
    emit({"type": "log", "level": "ok", "text": f"model ready in {load_s:.1f}s — {device}, {dtype_label}"})
    emit({"type": "model_ready", "seconds": round(load_s, 2)})

    pages_done = 0
    results = []
    eos_ids = [248044, 248046]

    for file in files:
        if controls.cancelled:
            break
        controls.gate()
        path = file["path"]
        name = file["name"]
        file_start = time.time()
        tokens = 0
        markdown_parts = []

        workdir = None
        try:
            if name.lower().endswith(".pdf"):
                workdir = tempfile.mkdtemp(prefix="higgs-pdf-")
                dpi = 150 if hires else 120
                page_images = rasterize_pdf(path, dpi, workdir)
            else:
                page_images = [path]

            def generate_batch(images, dev):
                """Generate for a list of page images; returns [(text, tok), …]."""
                inputs = processor(
                    text=[chat_text] * len(images),
                    images=images,
                    padding=True,
                    return_tensors="pt",
                ).to(dev)
                with torch.inference_mode():
                    out = model.generate(
                        **inputs,
                        max_new_tokens=16384,
                        do_sample=False,
                        eos_token_id=eos_ids,
                        pad_token_id=248044,
                    )
                in_len = inputs["input_ids"].shape[-1]
                outcomes = []
                for j in range(len(images)):
                    row = out[j][in_len:]
                    tok = int(((row != 248044) & (row != 248046)).sum())
                    text = processor.tokenizer.decode(
                        row, skip_special_tokens=True
                    ).strip()
                    outcomes.append((text, tok))
                return outcomes

            def process_chunk(chunk_jobs):
                """Run a batch; OOM cascades: smaller batch → single → CPU."""
                images = [Image.open(p).convert("RGB") for _, p in chunk_jobs]
                try:
                    return generate_batch(images, device)
                except torch.cuda.OutOfMemoryError:
                    if len(images) > 1:
                        emit({
                            "type": "log", "level": "warn",
                            "text": f"batch of {len(images)} hit VRAM limit — retrying pages one by one",
                        })
                        outcomes = []
                        for img in images:
                            try:
                                outcomes.append(generate_batch([img], device)[0])
                            except torch.cuda.OutOfMemoryError:
                                if device == "cpu":
                                    raise
                                switch_to_cpu()
                                outcomes.append(generate_batch([img], device)[0])
                        return outcomes
                    if device == "cpu":
                        raise
                    switch_to_cpu()
                    return generate_batch(images, device)

            for batch_start in range(0, len(page_images), BATCH):
                if controls.cancelled:
                    break
                controls.gate()
                if controls.cancelled:
                    break
                chunk_jobs = [
                    (pi, page_images[pi])
                    for pi in range(batch_start, min(batch_start + BATCH, len(page_images)))
                ]
                labels = [
                    f"{name} [{pi + 1}/{len(page_images)}]" if len(page_images) > 1 else name
                    for pi, _ in chunk_jobs
                ]
                emit({
                    "type": "log", "level": "info",
                    "text": f"pages {pages_done + 1}–{pages_done + len(chunk_jobs)}/{pages_total} — {', '.join(labels)}",
                })

                pg_start = time.time()
                try:
                    if os.environ.get("HIGGS_DEMO") == "1":
                        outcomes = simulate_outcomes(
                            [(name, pi + 1, len(page_images)) for pi, _ in chunk_jobs],
                            controls,
                        )
                    else:
                        outcomes = process_chunk(chunk_jobs)
                except Exception as e:
                    outcomes = [("", 0)] * len(chunk_jobs)
                    emit({
                        "type": "log", "level": "warn",
                        "text": f"pages failed ({', '.join(labels)}): {str(e).splitlines()[0][:120]}",
                    })
                gen_time = time.time() - pg_start
                total_new = sum(tok for _, tok in outcomes)
                rate = total_new / gen_time if gen_time > 0 else 0
                emit({
                    "type": "log", "level": "ok",
                    "text": f"batch of {len(chunk_jobs)} → {total_new} tok in {gen_time:.1f}s ({rate:.0f} tok/s)",
                })

                for (label, (text, tok)) in zip(labels, outcomes):
                    emit({"type": "log", "level": "ok", "text": f"{label} → {tok} tok"})
                    tokens += tok
                    markdown_parts.append(text)
                    markdown_parts.append("\n\n---\n\n")
                    pages_done += 1
                if markdown_parts and markdown_parts[-1] == "\n\n---\n\n":
                    markdown_parts.pop()

                elapsed_total = time.time() - t0 - load_s
                eta = (elapsed_total / pages_done) * (pages_total - pages_done) if pages_done else 0
                emit({"type": "progress", "done": pages_done, "total": pages_total, "eta": eta, "rate": round(rate)})

            if controls.cancelled:
                break

        except Exception as e:
            emit({"type": "log", "level": "err", "text": f"{name} failed: {e}"})
        finally:
            if workdir:
                shutil.rmtree(workdir, ignore_errors=True)

        seconds = time.time() - file_start
        result = {
            "file": {"path": path, "name": name, "sizeKb": file.get("sizeKb", 0), "pages": file.get("pages", 1)},
            "tokens": tokens,
            "seconds": round(seconds, 2),
            "markdown": "".join(markdown_parts),
        }
        results.append(result)
        emit({"type": "file", "result": result})
        emit({
            "type": "log", "level": "ok",
            "text": f"{name} → markdown ({seconds:.1f}s, {tokens:,} tok)",
        })

    if controls.cancelled:
        emit({"type": "log", "level": "err", "text": "run cancelled by user"})
        emit({"type": "cancelled"})
        return

    total_s = time.time() - t0
    emit({"type": "log", "level": "sys", "text": f"run complete — {len(results)} documents in {total_s:.1f}s"})
    emit({"type": "done", "results": results, "elapsed": round(total_s, 2)})


def main():
    os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
    os.environ.setdefault("PYTORCH_NVML_BASED_CUDA_CHECK", "1")
    os.environ.setdefault("VLLM_USE_FLASHINFER_SAMPLER", "0")
    mode = sys.argv[1] if len(sys.argv) > 1 else "run"
    if mode == "scan":
        config = json.loads(sys.stdin.readline())
        emit({"type": "entries", "entries": scan(config)})
        return
    # config may arrive via argv (re-exec case) or stdin (first spawn)
    if len(sys.argv) > 2:
        config = json.loads(sys.argv[2])
    else:
        config = json.loads(sys.stdin.readline())

    if os.environ.get("HIGGS_USE_VLLM") == "1":
        # we are the re-exec'd venv process
        run_vllm(config, Controls())
        return

    # first spawn: backend selection — os.execv replaces this process when
    # the vLLM engine wins, so anything after this line runs on HF
    maybe_reexec_vllm(mode, config)
    run(config)


if __name__ == "__main__":
    main()
