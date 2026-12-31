#!/usr/bin/env python3
"""
server.py — local backend for the Evals for AI Engineers reader.

Serves:
  • the built React SPA (web/dist)
  • /api/book        merged structured book data
  • /api/progress    GET / POST reading progress (data/progress.json)
  • /api/tts         POST {text, voice, language, instruct?} → WAV via local Qwen3-TTS
  • /api/tts/status  model state / device / voices
  • /figures/*       extracted figures & equation images

Run with:  /usr/bin/python3.12 server.py [--port 8791]
"""
import argparse
from contextlib import asynccontextmanager
import hashlib
from importlib.util import find_spec
import json
import os
import re
import sys
import threading
import time
import traceback
from pathlib import Path
from library import BUILTIN_ID, chapter_preview, library_routes, progress_summary, read_json, write_json
from narration import NarrationStore

HERE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("READER_DATA_DIR", HERE / "data")).expanduser().resolve()
BOOKS_FOLDER = Path(os.environ.get("READER_BOOKS_DIR", HERE / "books")).expanduser().resolve()
FIGURES = DATA / "figures"
CACHE = DATA / "audio_cache"
AUDIO_DIR = DATA / "audio"
CHAPTERS_DIR = DATA / "chapters"
BOOK_JSON = DATA / "book.json"
PROGRESS_JSON = DATA / "progress.json"
QUIZZES_DIR = DATA / "quizzes"
QUIZ_PROGRESS_JSON = DATA / "quiz_progress.json"
WEB_DIST = HERE / "web" / "dist"
MODEL_DIR = Path(os.environ.get("READER_TTS_MODEL", HERE / "models" / "qwen3-tts-0.6b")).expanduser().resolve()
KOKORO_DIR = Path(os.environ.get("READER_KOKORO_MODEL", HERE / "models" / "kokoro")).expanduser().resolve()
MODEL_TAG = "qwen3-tts-0.6b-customvoice-v1"
VIDEO_DIR = HERE.parent / "chapter1-video" / "renders"
VIDEO_PATH = VIDEO_DIR / "chapter1-explainer.mp4"
POSTER_PATH = VIDEO_DIR / "chapter1-poster.png"
BUILTIN_COVER = "cover-evals-for-ai-engineers.png"
BUILTIN_SOURCE = DATA / "builtin-source.json"
APPEARANCE_JSON = DATA / "appearance.json"
APPEARANCE_LOCK = threading.Lock()
THEMES = ("light", "dark", "sepia", "midnight", "ocean", "forest", "rose", "contrast")
NARRATION = NarrationStore(DATA, KOKORO_DIR)

CACHE.mkdir(parents=True, exist_ok=True)
CHAPTERS_DIR.mkdir(parents=True, exist_ok=True)

# make sure offline / no telemetry checks happen
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

from fastapi import FastAPI, Request, Response, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

@asynccontextmanager
async def lifespan(_app):
    if os.environ.get("READER_EAGER_TTS", "0") == "1" and has_live_tts():
        ensure_tts_thread()
    NARRATION.start()
    auto_queue_narration()
    yield


def auto_queue_narration():
    """Queue Kokoro narration for converted books that still need audio."""
    if os.environ.get("READER_AUTO_NARRATION", "1") != "1":
        return
    try:
        if NARRATION.available():
            NARRATION.enqueue()
    except Exception as error:
        print(f"[narration] automatic queue skipped: {error}", flush=True)


app = FastAPI(title="Local Bookshelf", docs_url=None, redoc_url=None, lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.get("/api/desktop-ready", response_class=PlainTextResponse)
def desktop_ready():
    if not (WEB_DIST / "index.html").is_file():
        raise HTTPException(status_code=503, detail="Frontend build is unavailable.")
    return hashlib.sha256(os.fsencode(HERE)).hexdigest()


@app.get("/api/appearance")
def get_appearance():
    return read_json(APPEARANCE_JSON, {}) or {}


@app.put("/api/appearance")
def save_appearance(settings: dict):
    theme = settings.get("theme")
    if theme not in THEMES:
        raise HTTPException(422, "Choose a supported theme.")
    with APPEARANCE_LOCK:
        write_json(APPEARANCE_JSON, {"theme": theme})
    return {"theme": theme}


@app.get("/api/narration")
def narration_status():
    return NARRATION.status()


@app.post("/api/narration", status_code=202)
def queue_narration(selection: dict):
    book_ids = selection.get("bookIds")
    if book_ids is not None and (not isinstance(book_ids, list) or not book_ids
                                 or not all(isinstance(book_id, str) for book_id in book_ids)):
        raise HTTPException(422, "Select a book to narrate.")
    if book_ids and not set(book_ids).issubset(book["id"] for book in NARRATION.chapter_index()):
        raise HTTPException(404, "One of the selected books is unavailable.")
    try:
        NARRATION.enqueue(book_ids)
    except ValueError as error:
        raise HTTPException(503, str(error))
    return {"ok": True}

# ---------------------------------------------------------------------------
# Book data
# ---------------------------------------------------------------------------


def load_book():
    base = {"title": "Evals for AI Engineers", "chapters": []}
    if BOOK_JSON.exists():
        base = json.loads(BOOK_JSON.read_text(encoding="utf-8"))
    chapters = {c["id"]: c for c in base.get("chapters", [])}
    # per-chapter files written incrementally override/add to the base book
    if CHAPTERS_DIR.exists():
        for p in sorted(CHAPTERS_DIR.glob("ch*.json")):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                for c in d.get("chapters", []):
                    chapters[c["id"]] = c
            except Exception as e:
                print("[book] failed reading", p, e, flush=True)

    def sort_key(c):
        try:
            return (0, int(re.sub(r"\D", "", str(c.get("number", "999")))))
        except Exception:
            return (1, 999)

    base["chapters"] = sorted(chapters.values(), key=sort_key)
    return base


@app.get("/api/book")
def api_book():
    book = load_book()
    book["hasExplainer"] = VIDEO_PATH.is_file()
    source = builtin_pdf()
    if source:
        book.update({
            "sourceUrl": "/api/book/original", "viewUrl": "/api/book/view", "format": "PDF",
            "pageCount": builtin_record().get("pageCount"),
        })
    if (FIGURES / BUILTIN_COVER).is_file():
        book["coverUrl"] = f"/figures/{BUILTIN_COVER}"
    return JSONResponse(book)


def builtin_record():
    return read_json(BUILTIN_SOURCE, {}) or {}


def builtin_pdf():
    filename = builtin_record().get("fileName")
    if not filename or Path(filename).name != filename:
        return None
    source = BOOKS_FOLDER / filename
    return source if source.is_file() and not source.is_symlink() else None


@app.get("/api/book/original")
@app.get("/api/book/view")
def builtin_original(request: Request):
    source = builtin_pdf()
    if not source:
        raise HTTPException(404, "The source PDF could not be found in the books folder.")
    disposition = "inline" if request.url.path.endswith("/view") else "attachment"
    return FileResponse(source, filename=source.name, media_type="application/pdf", content_disposition_type=disposition)


def builtin_summary():
    if not BOOK_JSON.is_file():
        return None
    book = load_book()
    if not book["chapters"]:
        return None
    progress = read_json(PROGRESS_JSON, {}) or {}
    source = builtin_pdf()
    return {
        "id": BUILTIN_ID,
        "title": book["title"],
        "subtitle": book.get("subtitle"),
        "authors": book.get("authors", ""),
        "chapterCount": len(book["chapters"]),
        "contents": chapter_preview(book["chapters"]),
        "format": "PDF" if source else None,
        "pageCount": builtin_record().get("pageCount"),
        "sourceUrl": "/api/book/original" if source else None,
        "viewUrl": "/api/book/view" if source else None,
        "origin": "folder" if source else None,
        "coverUrl": f"/figures/{BUILTIN_COVER}" if (FIGURES / BUILTIN_COVER).is_file() else None,
        "lastReadAt": progress.get("updatedAt"),
        "resumeChapterId": progress.get("chapterId") if progress.get("updatedAt") else None,
        "progress": progress_summary(progress, book["chapters"], builtin_record().get("pageCount")),
        "builtin": True,
    }


# ---------------------------------------------------------------------------
# Progress
# ---------------------------------------------------------------------------

_prog_lock = threading.Lock()
app.include_router(library_routes(
    DATA / "library", BOOKS_FOLDER, threading.Lock(), builtin_summary,
    lambda: builtin_record().get("contentHash") if BOOK_JSON.is_file() else None,
    auto_queue_narration,
))


@app.get("/api/progress")
def get_progress():
    if PROGRESS_JSON.exists():
        try:
            return JSONResponse(json.loads(PROGRESS_JSON.read_text(encoding="utf-8")))
        except Exception:
            pass
    return JSONResponse({})


@app.post("/api/progress")
async def post_progress(request: Request):
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="invalid json")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="progress must be an object")
    with _prog_lock:
        tmp = PROGRESS_JSON.with_suffix(".tmp")
        tmp.write_text(json.dumps(body, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, PROGRESS_JSON)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Quizzes (data/quizzes/chN.json) + learner quiz progress (data/quiz_progress.json)
# ---------------------------------------------------------------------------

_quiz_prog_lock = threading.Lock()


def load_quizzes():
    out = {}
    if QUIZZES_DIR.exists():
        for p in sorted(QUIZZES_DIR.glob("ch*.json")):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                cid = d.get("chapterId")
                if cid and isinstance(d.get("questions"), list) and d["questions"]:
                    out[cid] = d
            except Exception as e:
                print("[quiz] failed reading", p, e, flush=True)
    return out


@app.get("/api/quizzes")
def api_quizzes():
    return JSONResponse({"quizzes": load_quizzes()})


@app.get("/api/quiz-progress")
def get_quiz_progress():
    if QUIZ_PROGRESS_JSON.exists():
        try:
            return JSONResponse(json.loads(QUIZ_PROGRESS_JSON.read_text(encoding="utf-8")))
        except Exception:
            pass
    return JSONResponse({})


@app.post("/api/quiz-progress")
async def post_quiz_progress(request: Request):
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="invalid json")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="quiz progress must be an object")
    with _quiz_prog_lock:
        tmp = QUIZ_PROGRESS_JSON.with_suffix(".tmp")
        tmp.write_text(json.dumps(body, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, QUIZ_PROGRESS_JSON)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Local Qwen3-TTS
# ---------------------------------------------------------------------------

VOICES = [
    {"id": "ryan", "name": "Ryan", "lang": "English", "desc": "Dynamic male voice with rhythm"},
    {"id": "aiden", "name": "Aiden", "lang": "English", "desc": "Sunny American male voice"},
    {"id": "serena", "name": "Serena", "lang": "Chinese", "desc": "Warm, gentle young female voice"},
    {"id": "vivian", "name": "Vivian", "lang": "Chinese", "desc": "Bright young female voice"},
    {"id": "uncle_fu", "name": "Uncle Fu", "lang": "Chinese", "desc": "Seasoned male voice, mellow timbre"},
    {"id": "dylan", "name": "Dylan", "lang": "Chinese", "desc": "Youthful Beijing male voice"},
    {"id": "eric", "name": "Eric", "lang": "Chinese", "desc": "Lively Chengdu male voice"},
    {"id": "ono_anna", "name": "Ono Anna", "lang": "Japanese", "desc": "Playful Japanese female voice"},
    {"id": "sohee", "name": "Sohee", "lang": "Korean", "desc": "Warm Korean female voice"},
]
VOICE_IDS = {v["id"] for v in VOICES}
LANGUAGES = ["English", "Chinese", "Japanese", "Korean", "German", "French", "Russian", "Portuguese", "Spanish", "Italian"]

tts_state = {
    "state": "idle",       # idle | loading | ready | error
    "device": None,
    "error": None,
    "model": None,
    "dtype": None,
    "loading_seconds": None,
}
tts_lock = threading.Lock()
tts_ready = threading.Event()
tts_thread = None


def _load_model():
    t0 = time.time()
    tts_state["state"] = "loading"
    try:
        import torch
        torch.set_num_threads(min(16, os.cpu_count() or 8))
        from qwen_tts import Qwen3TTSModel

        model = None
        # Prefer GPU when there is enough free VRAM (about 3.2 GB is needed).
        try:
            if torch.cuda.is_available():
                free, _total = torch.cuda.mem_get_info(0)
                free_gb = free / (1024 ** 3)
                print(f"[tts] CUDA available, free VRAM {free_gb:.2f} GB", flush=True)
                if free_gb >= 3.2:
                    try:
                        model = Qwen3TTSModel.from_pretrained(
                            str(MODEL_DIR), device_map="cuda:0", dtype=torch.bfloat16
                        )
                        tts_state["device"] = "cuda:0"
                        tts_state["dtype"] = "bfloat16"
                        print("[tts] loaded on cuda:0 (bfloat16)", flush=True)
                    except Exception as e:
                        print("[tts] GPU load failed, falling back to CPU:", str(e)[:200], flush=True)
                        model = None
                        torch.cuda.empty_cache()
        except Exception as e:
            print("[tts] CUDA check failed:", str(e)[:200], flush=True)

        if model is None:
            model = Qwen3TTSModel.from_pretrained(str(MODEL_DIR), device_map="cpu", dtype=torch.float32)
            tts_state["device"] = "cpu"
            tts_state["dtype"] = "float32"
            print("[tts] loaded on cpu (float32)", flush=True)

        tts_state["model"] = model
        tts_state["state"] = "ready"
        tts_state["loading_seconds"] = round(time.time() - t0, 1)
        print(f"[tts] model ready in {tts_state['loading_seconds']}s on {tts_state['device']}", flush=True)
    except Exception as e:
        tts_state["state"] = "error"
        tts_state["error"] = f"{type(e).__name__}: {e}"
        print("[tts] LOAD ERROR:", traceback.format_exc()[-1500:], flush=True)
    finally:
        tts_ready.set()


def ensure_tts_thread():
    global tts_thread
    if tts_thread is None:
        tts_thread = threading.Thread(target=_load_model, name="qwen-tts-loader", daemon=True)
        tts_thread.start()


def clean_tts_text(text: str) -> str:
    text = text.replace("\u00a0", " ").replace("\u2010", "-").replace("\u2011", "-")
    text = text.replace("\u2018", "'").replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')
    text = re.sub(r"\s+", " ", text).strip()
    return text


def audio_cache_path(text, voice, language, instruct):
    key = hashlib.sha1(
        json.dumps([MODEL_TAG, voice, language, instruct or "", text], ensure_ascii=False).encode("utf-8")
    ).hexdigest()
    return CACHE / f"{key}.wav"


SENTENCE_SPLIT = re.compile(r"(?<=[.!?…])\s+")


def split_for_tts(text: str, max_len: int = 260):
    """Split over-long text at sentence/comma/clause boundaries."""
    if len(text) <= max_len:
        return [text]
    parts = []
    for sent in SENTENCE_SPLIT.split(text):
        sent = sent.strip()
        if not sent:
            continue
        if len(sent) <= max_len:
            parts.append(sent)
            continue
        # split at commas / semicolons / colons
        buf = ""
        for piece in re.split(r"(?<=[,;:])\s+", sent):
            if not buf:
                buf = piece
            elif len(buf) + 1 + len(piece) <= max_len:
                buf += " " + piece
            else:
                parts.append(buf)
                buf = piece
        if buf:
            parts.append(buf)
    # hard-split anything still too long
    out = []
    for p in parts:
        while len(p) > max_len:
            cut = p.rfind(" ", 0, max_len)
            if cut < max_len // 2:
                cut = max_len
            out.append(p[:cut].strip())
            p = p[cut:].strip()
        if p:
            out.append(p)
    return out


@app.get("/api/tts/status")
def tts_status():
    return JSONResponse(
        {
            "state": tts_state["state"],
            "device": tts_state["device"],
            "dtype": tts_state["dtype"],
            "error": tts_state["error"],
            "loading_seconds": tts_state["loading_seconds"],
            "voices": VOICES,
            "languages": LANGUAGES,
            "default_voice": "ryan",
            "default_language": "English",
            "live_tts": has_live_tts(),
            "cached_segments": len(list(CACHE.glob("*.wav"))),
            "model": str(MODEL_DIR),
        }
    )


@app.post("/api/tts")
async def tts(request: Request):
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="invalid json")
    text = clean_tts_text(str(body.get("text", "")))
    if not text:
        raise HTTPException(status_code=400, detail="empty text")
    if len(text) > 900:
        raise HTTPException(status_code=400, detail="text too long (max 900 chars)")
    voice = str(body.get("voice", "ryan")).lower().strip()
    if voice not in VOICE_IDS:
        raise HTTPException(status_code=400, detail=f"unknown voice {voice!r}")
    language = str(body.get("language", "English"))
    if language not in LANGUAGES:
        raise HTTPException(status_code=400, detail=f"unknown language {language!r}")
    instruct = body.get("instruct")
    instruct = str(instruct).strip() if instruct else None
    if instruct and len(instruct) > 300:
        raise HTTPException(status_code=400, detail="instruct too long")

    path = audio_cache_path(text, voice, language, instruct)
    if path.exists():
        return Response(content=path.read_bytes(), media_type="audio/wav", headers={"X-Cache": "hit"})

    if not has_live_tts():
        raise HTTPException(503, "Install the optional Qwen3-TTS model or use an on-device browser voice.")
    ensure_tts_thread()
    # wait for the model (load takes ~20-60s on CPU the first time)
    if not tts_ready.wait(timeout=300):
        raise HTTPException(status_code=503, detail="TTS model still loading")
    if tts_state["state"] != "ready":
        raise HTTPException(status_code=503, detail=f"TTS unavailable: {tts_state['error']}")

    # run generation in a dedicated worker thread (avoid blocking the event loop)
    result = {}

    def work():
        try:
            import soundfile as sf
            with tts_lock:
                if path.exists():
                    result["cached"] = True
                    return
                model = tts_state["model"]
                # Neutral "technical narrator" sampling: lower temperature keeps delivery flat
                # and prevents the 0.6B model from looping/overshooting on short sentences.
                words = max(1, len(text.split()))
                cap = max(40, int(12 * ((words / 2.6 + 0.8) * 1.9 + 1.2)) + 16)
                kwargs = dict(text=text, language=language, speaker=voice,
                              temperature=0.5, subtalker_temperature=0.45, max_new_tokens=cap)
                if instruct:
                    kwargs["instruct"] = instruct  # ignored by the 0.6B checkpoint
                t0 = time.time()
                wavs, sr = model.generate_custom_voice(**kwargs)
                wav = wavs[0]
                tmp = path.with_suffix(".tmp.wav")
                sf.write(str(tmp), wav, sr, subtype="PCM_16")
                os.replace(tmp, path)
                result["seconds"] = round(time.time() - t0, 2)
                result["audio_seconds"] = round(len(wav) / sr, 2)
                print(f"[tts] {voice} {len(text)} chars → {result['audio_seconds']}s audio in {result['seconds']}s", flush=True)
        except Exception as e:
            result["error"] = f"{type(e).__name__}: {e}"
            print("[tts] GENERATION ERROR:", traceback.format_exc()[-1200:], flush=True)

    th = threading.Thread(target=work, daemon=True)
    th.start()
    # poll without blocking the event loop
    while th.is_alive():
        import asyncio
        await asyncio.sleep(0.1)
    if "error" in result:
        raise HTTPException(status_code=500, detail=result["error"])
    if not path.exists():
        raise HTTPException(status_code=500, detail="audio not produced")
    hdrs = {"X-Cache": "miss"}
    if "seconds" in result:
        hdrs["X-Gen-Seconds"] = str(result["seconds"])
        hdrs["X-Audio-Seconds"] = str(result["audio_seconds"])
    return Response(content=path.read_bytes(), media_type="audio/wav", headers=hdrs)


# ---------------------------------------------------------------------------
# Static files (figures + built React app)
# ---------------------------------------------------------------------------

if FIGURES.exists():
    app.mount("/figures", StaticFiles(directory=str(FIGURES)), name="figures")

app.mount("/audio/narrated", StaticFiles(directory=NARRATION.files), name="narrated-audio")

if AUDIO_DIR.exists():
    app.mount("/audio", StaticFiles(directory=str(AUDIO_DIR)), name="audio")

# ---------------------------------------------------------------------------
# Chapter explainer video (the HyperFrames film lives in ../chapter1-video)
# ---------------------------------------------------------------------------
import re as _re
from fastapi.responses import StreamingResponse, FileResponse as _FileResponse
@app.get("/video/chapter1-explainer.mp4")
def video_explainer(request: Request):
    if not VIDEO_PATH.exists():
        raise HTTPException(status_code=404, detail="video not rendered yet")
    size = VIDEO_PATH.stat().st_size
    range_header = request.headers.get("range")
    start, end, status = 0, size - 1, 200
    if range_header:
        m = _re.match(r"bytes=(\d*)-(\d*)", range_header)
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
            if m.group(2):
                end = min(int(m.group(2)), size - 1)
            if start > end or start >= size:
                raise HTTPException(status_code=416, headers={"Content-Range": f"bytes */{size}"})
            status = 206
    length = end - start + 1

    def stream():
        with open(VIDEO_PATH, "rb") as f:
            f.seek(start)
            left = length
            while left > 0:
                chunk = f.read(min(512 * 1024, left))
                if not chunk:
                    break
                left -= len(chunk)
                yield chunk

    headers = {"Accept-Ranges": "bytes", "Content-Length": str(length), "Cache-Control": "no-cache"}
    if status == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    return StreamingResponse(stream(), status_code=status, media_type="video/mp4", headers=headers)


@app.get("/video/chapter1-poster.png")
def video_poster():
    if not POSTER_PATH.exists():
        raise HTTPException(status_code=404)
    return _FileResponse(str(POSTER_PATH), media_type="image/png")

if WEB_DIST.exists():
    assets = WEB_DIST / "assets"
    if assets.exists():
        app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")
    app_icons = WEB_DIST / "app-icons"
    if app_icons.exists():
        app.mount("/app-icons", StaticFiles(directory=str(app_icons)), name="app-icons")

    @app.get("/manifest.webmanifest")
    def manifest():
        path = WEB_DIST / "manifest.webmanifest"
        if not path.is_file():
            raise HTTPException(status_code=404)
        return FileResponse(path, media_type="application/manifest+json")

    @app.get("/")
    def index():
        return FileResponse(str(WEB_DIST / "index.html"))

    @app.get("/{full_path:path}")
    def spa_fallback(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("figures/"):
            raise HTTPException(status_code=404)
        return FileResponse(str(WEB_DIST / "index.html"))
else:

    @app.get("/")
    def index_missing():
        return JSONResponse({"error": "frontend not built yet — run npm run build in web/"}, status_code=503)


def has_live_tts():
    return MODEL_DIR.is_dir() and find_spec("qwen_tts") is not None and find_spec("torch") is not None


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=int(os.environ.get("READER_PORT", "8791")))
    ap.add_argument("--no-eager-tts", action="store_true")
    args = ap.parse_args()
    if args.no_eager_tts:
        os.environ["READER_EAGER_TTS"] = "0"
    import uvicorn

    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")
