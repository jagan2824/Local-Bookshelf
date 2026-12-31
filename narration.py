"""Generate searchable, offline chapter narration and keep a resumable local queue."""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
from html import unescape
from importlib.util import find_spec
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

from library import BOOK_ID, BUILTIN_ID, read_json, write_json

MODEL_REPO = "hexgrad/Kokoro-82M"
VOICE = "am_michael"
SPEED = 0.98
SAMPLE_RATE = 24000
STYLE = "kokoro-michael-technical-v1"
GAP_SECONDS = 0.13
CHAPTER_ID = re.compile(r"[a-zA-Z0-9_-]+")
PROTECT = "\ue000"
ABBREVIATIONS = re.compile(r"\b(?:e\.g\.|i\.e\.|et al\.|Dr\.|Mr\.|Ms\.|Mrs\.|Fig\.|Eq\.|vs\.|No\.|pp\.|etc\.)|(?<=\d)\.(?=\d)", re.IGNORECASE)
SENTENCE_END = re.compile(r"[.!?…][”’\x22')\]]*(?=\s+|$)")
TECHNICAL_TERMS = {
    "AI": "A I", "API": "A P I", "APIs": "A P eyes",
    "CPU": "C P U", "CPUs": "C P yous", "GPU": "G P U", "GPUs": "G P yous",
    "LLM": "L L M", "LLMs": "L L ems", "vLLM": "V L L M", "KV": "K V",
    "VRAM": "V ram", "HBM": "H B M", "FP16": "F P sixteen", "FP32": "F P thirty-two",
    "BF16": "B F sixteen", "INT8": "int eight", "INT4": "int four", "LoRA": "low rah",
    "ONNX": "on ex", "CUDA": "koo duh", "NVIDIA": "Nvidia", "Qwen": "kwen",
}
TERM_PATTERN = re.compile(r"\b(?:" + "|".join(TECHNICAL_TERMS) + r")\b")


def readable(value):
    value = re.sub(r"<br\s*/?>", " ", str(value or ""), flags=re.I)
    return " ".join(unescape(re.sub(r"<[^>]*>", "", value)).split())


def paragraphs(block):
    kind = block.get("t")
    if kind in {"p", "h2", "h3", "h4", "blockquote"}:
        return [readable(block.get("html") or block.get("text"))]
    if kind in {"ul", "ol"}:
        return [readable(item) for item in block.get("items", [])]
    if kind == "admonition":
        intro = [readable(block.get("title_html"))]
        return intro + [line for child in block.get("blocks", []) for line in paragraphs(child)]
    if kind == "dl":
        return [
            line for item in block.get("items", [])
            for line in [readable(item.get("dt_html")), *[text for child in item.get("dd", []) for text in paragraphs(child)]]
        ]
    if kind == "footnotes":
        return [readable(item.get("html") or item.get("text")) for item in block.get("items", [])]
    if kind == "figure":
        caption = readable(block.get("caption_html") or block.get("caption"))
        if not re.fullmatch(r"(?:page|(?:figure|image) on page) \d+", caption, re.I):
            return [caption]
    return []


def sentences(paragraph):
    protected = ABBREVIATIONS.sub(lambda match: match[0].replace(".", PROTECT), paragraph)
    start = 0
    for match in SENTENCE_END.finditer(protected):
        part = paragraph[start:match.end()].strip()
        if re.search(r"\w", part):
            yield part
        start = match.end()
    tail = paragraph[start:].strip()
    if re.search(r"\w", tail):
        yield tail


def spoken_text(raw):
    text = TERM_PATTERN.sub(lambda match: TECHNICAL_TERMS[match[0]], raw)
    return text.replace("\u00ad", "").replace("\u2010", "-").replace("\u2011", "-").replace("→", " to ")


class KokoroNarrator:
    def __init__(self, model_dir):
        import numpy as np
        import torch
        from kokoro import KModel, KPipeline
        from loguru import logger

        logger.disable("kokoro")
        torch.set_num_threads(min(4, os.cpu_count() or 1))
        torch.set_float32_matmul_precision("high")
        device = "cuda" if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] > 1_250_000_000 else "cpu"
        model = KModel(repo_id=MODEL_REPO, config=str(model_dir / "config.json"),
                       model=str(model_dir / "kokoro-v1_0.pth")).to(device).eval()
        self.pipeline = KPipeline(lang_code="a", repo_id=MODEL_REPO, model=model)
        self.voice = str(model_dir / "voices" / f"{VOICE}.pt")
        self.pipeline.voices[self.voice] = self.pipeline.load_voice(self.voice).to(model.device)
        self.device = device
        self.np = np
        self.torch = torch

    def synthesize(self, lines):
        chunks = []
        segments = []
        offset = 0
        silence = self.np.zeros(round(GAP_SECONDS * SAMPLE_RATE), dtype=self.np.float32)
        with self.torch.inference_mode():
            for line in lines:
                tokens = []
                owners = {}
                raw_sentences = list(sentences(line))
                for index, sentence in enumerate(raw_sentences):
                    _, words = self.pipeline.g2p(spoken_text(sentence))
                    if not words:
                        continue
                    if tokens:
                        tokens[-1].whitespace = " "
                    owners.update((id(word), index) for word in words)
                    tokens.extend(words)
                timings = {}
                if tokens:
                    for result in self.pipeline.generate_from_tokens(tokens, voice=self.voice, speed=SPEED):
                        audio = result.audio.numpy().reshape(-1)
                        if not len(audio):
                            continue
                        start = offset / SAMPLE_RATE
                        duration = len(audio) / SAMPLE_RATE
                        for word in result.tokens or ():
                            if word.start_ts is None or word.end_ts is None:
                                continue
                            index = owners[id(word)]
                            begin = start + min(duration, max(0.0, float(word.start_ts)))
                            end = start + min(duration, max(0.0, float(word.end_ts)))
                            if index in timings:
                                timings[index][1] = max(timings[index][1], end)
                            else:
                                timings[index] = [begin, end]
                        chunks.append(audio)
                        offset += len(audio)
                if timings:
                    for index, (start, end) in sorted(timings.items()):
                        raw = raw_sentences[index]
                        if end > start:
                            segments.append({"i": len(segments), "text": raw, "raw": raw,
                                             "start": round(start, 4), "end": round(end, 4)})
                if tokens and chunks:
                    chunks.append(silence)
                    offset += len(silence)
        audio = self.np.concatenate(chunks) if chunks else self.np.zeros(0, dtype=self.np.float32)
        return audio, segments


class NarrationStore:
    def __init__(self, data, models):
        self.data = Path(data).resolve()
        self.model = Path(models).resolve()
        self.root = self.data / "narration"
        self.files = self.root / "files"
        self.work = self.root / "work"
        self.jobs_path = self.root / "queue.json"
        self.log_path = self.root / "worker.log"
        self.files.mkdir(parents=True, exist_ok=True)
        self.work.mkdir(exist_ok=True)

    @contextmanager
    def locked(self, name):
        with (self.root / name).open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def available(self):
        return (
            (self.model / "config.json").is_file() and (self.model / "kokoro-v1_0.pth").is_file()
            and (self.model / "voices" / f"{VOICE}.pt").is_file()
            and all(find_spec(name) for name in ("kokoro", "misaki", "soundfile", "torch", "en_core_web_sm"))
        )

    def builtin_chapters(self):
        base = read_json(self.data / "book.json")
        if not base:
            return []
        chapters = {chapter["id"]: chapter for chapter in base.get("chapters", [])}
        for path in sorted((self.data / "chapters").glob("ch*.json")):
            for chapter in (read_json(path, {}) or {}).get("chapters", []):
                chapters[chapter["id"]] = chapter
        return sorted(chapters.values(), key=lambda chapter: int(re.sub(r"\D", "", str(chapter.get("number", ""))) or 999))

    def chapter_index(self):
        books = []
        builtin = read_json(self.data / "book.json")
        if builtin:
            chapters = self.builtin_chapters()
            books.append({"id": BUILTIN_ID, "title": builtin["title"], "chapters": chapters})
        for path in sorted((self.data / "library").glob("*/metadata.json")):
            if not BOOK_ID.fullmatch(path.parent.name):
                continue
            book = read_json(path)
            if book:
                contents = book.get("contents")
                if not contents:
                    contents = (read_json(path.parent / "book.json", {}) or {}).get("chapters", [])
                books.append({"id": path.parent.name, "title": book["title"], "chapters": contents})
        return books

    def read_chapters(self, book_id):
        if book_id == BUILTIN_ID:
            return self.builtin_chapters()
        if not BOOK_ID.fullmatch(book_id):
            return []
        return (read_json(self.data / "library" / book_id / "book.json", {}) or {}).get("chapters", [])

    def legacy_ready(self, book_id, chapter_id):
        if book_id != BUILTIN_ID or not CHAPTER_ID.fullmatch(chapter_id):
            return False
        audio = self.data / "audio"
        manifest = read_json(audio / f"{chapter_id}.json", {}) or {}
        blocks = manifest.get("blocks", [])
        return bool(blocks) and all(block.get("file") and (audio / block["file"]).is_file() for block in blocks)

    def saved(self, book_id, chapter_id):
        root = self.files / book_id
        metadata = read_json(root / f"{chapter_id}.json", {}) or {}
        if metadata.get("empty") or (metadata.get("blocks") and (root / f"{chapter_id}.flac").is_file()):
            return metadata
        return None

    def book_status(self, book, current):
        book_id = book["id"]
        available = []
        ready = 0
        for chapter in book["chapters"]:
            chapter_id = chapter["id"]
            saved = self.saved(book_id, chapter_id)
            if saved:
                ready += 1
                if not saved.get("empty"):
                    available.append({"id": chapter_id, "title": chapter["title"],
                                      "downloadUrl": f"/audio/narrated/{book_id}/{chapter_id}.flac"})
            elif self.legacy_ready(book_id, chapter_id):
                ready += 1
        total = len(book["chapters"])
        phase = "complete" if total and ready == total else current.get("phase", "ready")
        if phase == "complete" and ready < total:
            phase = "ready"
        return {
            "id": book_id, "title": book["title"], "phase": phase,
            "sectionsReady": ready, "sectionsTotal": total, "chapters": available,
            "current": current.get("current") if phase == "generating" else None,
            "error": current.get("error") if phase == "error" else None,
            "engine": "Qwen3-TTS" if book_id == BUILTIN_ID and not available else "Kokoro",
            "device": current.get("device"),
        }

    def status(self):
        jobs = read_json(self.jobs_path, {}) or {}
        return {"configured": self.available(), "engine": "Kokoro", "voice": "Michael", "speed": SPEED,
                "books": [self.book_status(book, jobs.get(book["id"], {})) for book in self.chapter_index()]}

    def edit_job(self, book_id, **changes):
        with self.locked("queue.lock"):
            jobs = read_json(self.jobs_path, {}) or {}
            jobs[book_id] = {**jobs.get(book_id, {}), **changes}
            write_json(self.jobs_path, jobs)

    def enqueue(self, book_ids=None):
        status = self.status()
        if not status["configured"]:
            raise ValueError("Install the local Kokoro voice with setup-narration.sh.")
        selection = set(book_ids) if book_ids else None
        pending = [book for book in status["books"] if book["sectionsTotal"] and book["phase"] != "complete"
                   and (not selection or book["id"] in selection)]
        with self.locked("queue.lock"):
            jobs = read_json(self.jobs_path, {}) or {}
            for book in pending:
                job = jobs.get(book["id"], {})
                if job.get("phase") not in {"queued", "generating"}:
                    jobs[book["id"]] = {"phase": "queued", "queuedAt": time.time()}
            write_json(self.jobs_path, jobs)
        if pending:
            self.start()

    def start(self):
        if not self.available():
            return
        with (self.root / "worker.lock").open("a") as worker_lock:
            try:
                fcntl.flock(worker_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return
            jobs = read_json(self.jobs_path, {}) or {}
            if not any(job.get("phase") in {"queued", "generating"} for job in jobs.values()):
                return
            descriptor = worker_lock.fileno()
            with self.log_path.open("a") as log:
                subprocess.Popen(
                    [sys.executable, str(Path(__file__).resolve()), "--data", str(self.data),
                     "--models", str(self.model), "--worker", "--worker-fd", str(descriptor)],
                    stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True, pass_fds=(descriptor,),
                    env={**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"},
                )

    def generate(self, descriptor=None):
        stream = os.fdopen(descriptor, "a") if descriptor is not None else (self.root / "worker.lock").open("a")
        with stream as worker_lock:
            if descriptor is None:
                fcntl.flock(worker_lock, fcntl.LOCK_EX)
            narrator = None
            while True:
                with self.locked("queue.lock"):
                    jobs = read_json(self.jobs_path, {}) or {}
                    pending = [(book_id, job) for book_id, job in jobs.items()
                               if job.get("phase") in {"queued", "generating"}]
                    if not pending:
                        # Release the worker lease before the next enqueue can acquire the queue lock.
                        worker_lock.close()
                        return
                book_id, _job = min(pending, key=lambda item: item[1].get("queuedAt", 0))
                chapters = self.read_chapters(book_id)
                try:
                    if not chapters:
                        raise ValueError("No chapters found for this book.")
                    if narrator is None:
                        narrator = KokoroNarrator(self.model)
                    self.edit_job(book_id, phase="generating", device=narrator.device, error=None)
                    for chapter in chapters:
                        if self.saved(book_id, chapter["id"]) or self.legacy_ready(book_id, chapter["id"]):
                            continue
                        self.render_chapter(book_id, chapter, narrator)
                    self.edit_job(book_id, phase="complete", current=None, error=None)
                except Exception as error:
                    import traceback
                    traceback.print_exc()
                    self.edit_job(book_id, phase="error", current=None, error=str(error)[:240])

    def render_chapter(self, book_id, chapter, narrator):
        import soundfile as sf

        chapter_id = chapter["id"]
        if not CHAPTER_ID.fullmatch(chapter_id):
            raise ValueError("Invalid chapter identifier.")
        plan = [(block["id"], [line for line in paragraphs(block) if re.search(r"\w", line)])
                for block in chapter["blocks"]]
        plan = [(block_id, lines) for block_id, lines in plan if lines]
        volume = self.files / book_id
        volume.mkdir(parents=True, exist_ok=True)
        manifest_path = volume / f"{chapter_id}.json"
        if not plan:
            write_json(manifest_path, {"empty": True, "blocks": []})
            return
        folder = self.work / book_id / chapter_id
        folder.mkdir(parents=True, exist_ok=True)
        checkpoint = folder / "checkpoint.json"
        fingerprint = hashlib.sha256(json.dumps([STYLE, plan], ensure_ascii=False).encode()).hexdigest()
        journal = read_json(checkpoint, {}) or {}
        parts = journal.get("parts", {}) if journal.get("fingerprint") == fingerprint else {}
        print(f"[narration] {book_id}/{chapter_id} {chapter['title']} ({len(plan)} blocks)", flush=True)
        for index, (block_id, lines) in enumerate(plan):
            destination = folder / f"{index}.flac"
            previous = parts.get(str(index))
            if previous is None or (previous["frames"] and not destination.is_file()):
                audio, segments = narrator.synthesize(lines)
                if len(audio):
                    temp = folder / f"{index}.tmp"
                    sf.write(temp, audio, SAMPLE_RATE, format="FLAC", subtype="PCM_16")
                    os.replace(temp, destination)
                parts[str(index)] = {"frames": len(audio), "segments": segments}
            if index == 0 or (index + 1) % 8 == 0 or index + 1 == len(plan):
                write_json(checkpoint, {"fingerprint": fingerprint, "parts": parts})
                self.edit_job(book_id, current={"title": chapter["title"], "done": index + 1, "total": len(plan)})
        relative_audio = f"narrated/{book_id}/{chapter_id}.flac"
        out_path = volume / f"{chapter_id}.flac"
        temp_out = folder / "assembled.flac"
        blocks, frames = [], 0
        with sf.SoundFile(temp_out, "w", samplerate=SAMPLE_RATE, channels=1, format="FLAC", subtype="PCM_16") as out:
            for index, (block_id, _lines) in enumerate(plan):
                part = parts[str(index)]
                if not part["frames"]:
                    continue
                audio, _rate = sf.read(folder / f"{index}.flac", dtype="int16")
                out.write(audio)
                offset = frames / SAMPLE_RATE
                segments = [
                    {**segment, "start": round(segment["start"] + offset, 4), "end": round(segment["end"] + offset, 4)}
                    for segment in part["segments"]
                ]
                if segments:
                    blocks.append({"id": block_id, "file": relative_audio,
                                   "duration": round(part["frames"] / SAMPLE_RATE, 4), "segments": segments})
                frames += part["frames"]
        if blocks:
            os.replace(temp_out, out_path)
        else:
            temp_out.unlink()
        write_json(manifest_path, {"chapterId": chapter_id, "engine": "Kokoro", "voice": VOICE,
                                   "language": "English", "sample_rate": SAMPLE_RATE, "style": STYLE,
                                   "duration": round(frames / SAMPLE_RATE, 3), "blocks": blocks, "empty": not blocks})
        shutil.rmtree(folder)
        print(f"[narration] saved {chapter['title']} ({frames / SAMPLE_RATE / 60:.1f} min)", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--models", type=Path, default=Path("models/kokoro"))
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--worker", action="store_true")
    mode.add_argument("--enqueue", nargs="*", metavar="BOOK_ID")
    mode.add_argument("--status", action="store_true")
    parser.add_argument("--worker-fd", type=int, help=argparse.SUPPRESS)
    args = parser.parse_args()
    store = NarrationStore(args.data, args.models)
    if args.worker:
        store.generate(args.worker_fd)
    elif args.status:
        print(json.dumps(store.status(), ensure_ascii=False, indent=2))
    else:
        store.enqueue(args.enqueue)
        print("Narration queued. Existing recordings are reused.")
