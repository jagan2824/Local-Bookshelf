"""Local library storage, uploads, and discovery of books dropped into the books folder."""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

BUILTIN_ID = "evals-for-ai-engineers"
BOOK_EXTENSIONS = {".pdf", ".epub"}
MAX_UPLOAD = 150 * 1024 * 1024
BOOK_ID = re.compile(r"[0-9a-f]{32}")


def read_json(path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(temporary, path)


def file_digest(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_source(source):
    size = source.stat().st_size
    if size > MAX_UPLOAD:
        raise HTTPException(413, "Choose a file under 150 MB.")
    if size == 0:
        raise HTTPException(422, "The file is empty.")
    if source.suffix.lower() == ".epub":
        try:
            with ZipFile(source) as archive:
                entry = archive.getinfo("mimetype")
                if entry.file_size != 20 or archive.read(entry) != b"application/epub+zip":
                    raise ValueError
                if sum(file.file_size for file in archive.infolist()) > 600 * 1024 * 1024:
                    raise ValueError
        except (BadZipFile, KeyError, ValueError, RuntimeError):
            raise HTTPException(422, "Choose a valid EPUB file with less than 600 MB of expanded content.")


def chapter_preview(chapters):
    return [{field: chapter[field] for field in ("id", "number", "title", "section", "start_page", "end_page") if field in chapter}
            for chapter in chapters]


def progress_summary(progress, contents, page_count=None):
    """Page-weighted reading progress shared by the shelf and the built-in book."""
    progress = progress if isinstance(progress, dict) else {}
    by_chapter = progress.get("byChapter") if isinstance(progress.get("byChapter"), dict) else {}
    chapters = [chapter for chapter in (contents or []) if isinstance(chapter, dict) and chapter.get("id")]

    def record_for(chapter_id):
        record = by_chapter.get(chapter_id)
        if isinstance(record, dict):
            return record
        if progress.get("chapterId") == chapter_id:
            return progress
        return {}

    def fraction(record):
        if record.get("done"):
            return 1.0
        percent = record.get("percent")
        if isinstance(percent, (int, float)) and not isinstance(percent, bool):
            return max(0.0, min(1.0, float(percent) / 100.0))
        return 0.0

    spans = []
    for chapter in chapters:
        start, end = chapter.get("start_page"), chapter.get("end_page")
        if isinstance(start, (int, float)) and isinstance(end, (int, float)) and end >= start:
            spans.append(max(1.0, float(end) - float(start) + 1))
        else:
            spans.append(1.0)
    span_total = sum(spans)
    if isinstance(page_count, (int, float)) and page_count > 0:
        total_pages = float(page_count)
        scale = total_pages / span_total if span_total > 0 else 1.0
    else:
        total_pages = span_total
        scale = 1.0

    read_pages = 0.0
    chapters_done = 0
    seconds_read = 0.0
    bookmarks = 0
    for chapter, span in zip(chapters, spans):
        record = record_for(chapter["id"])
        read_pages += fraction(record) * span * scale
        if record.get("done"):
            chapters_done += 1
        seconds = record.get("secondsRead")
        if isinstance(seconds, (int, float)) and not isinstance(seconds, bool):
            seconds_read += seconds
        marks = record.get("bookmarks")
        if isinstance(marks, list):
            bookmarks += len(marks)

    total_round = int(round(total_pages))
    if total_round > 0:
        read_round = min(total_round, max(0, int(round(read_pages))))
        percent = int(round(min(1.0, read_pages / total_pages) * 100))
    else:
        read_round = 0
        percent = 0
    chapters_total = len(chapters)
    return {
        "percent": percent,
        "pagesRead": read_round,
        "pagesTotal": total_round,
        "pagesLeft": max(0, total_round - read_round),
        "chaptersDone": chapters_done,
        "chaptersTotal": chapters_total,
        "secondsRead": int(round(seconds_read)),
        "bookmarks": bookmarks,
        "finished": bool(chapters_total and chapters_done == chapters_total),
    }


def library_routes(root, books_folder, lock, builtin_summary, builtin_digest, on_books_changed=None):
    root.mkdir(parents=True, exist_ok=True)
    books_folder.mkdir(parents=True, exist_ok=True)
    ignored_path = root / "removed-folder-books.json"
    router = APIRouter(prefix="/api/library")
    folder_snapshot = {}
    folder_errors = []
    scanning = False

    def directory_for(book_id):
        if not BOOK_ID.fullmatch(book_id):
            raise HTTPException(404, "Book not found.")
        directory = root / book_id
        if not (directory / "metadata.json").is_file():
            raise HTTPException(404, "Book not found.")
        return directory

    def entries():
        for directory in root.iterdir():
            if BOOK_ID.fullmatch(directory.name):
                metadata = read_json(directory / "metadata.json")
                if metadata:
                    yield directory, metadata

    def original_path(directory, metadata):
        suffix = ".pdf" if metadata["format"] == "PDF" else ".epub"
        return directory / f"original{suffix}"

    def summary(directory, metadata):
        progress = read_json(directory / "progress.json", {}) or {}
        contents = metadata.get("contents") or []
        if any(isinstance(chapter, dict) and "start_page" not in chapter for chapter in contents):
            book = read_json(directory / "book.json") or {}
            ranges = {chapter.get("id"): chapter for chapter in book.get("chapters", []) if isinstance(chapter, dict)}
            updated = []
            for chapter in contents:
                source = ranges.get(chapter.get("id")) if isinstance(chapter, dict) else None
                if source:
                    entry = dict(chapter)
                    for field in ("start_page", "end_page"):
                        if field in source:
                            entry[field] = source[field]
                    updated.append(entry)
                else:
                    updated.append(chapter)
            if updated != contents:
                contents = updated
                metadata = {**metadata, "contents": updated}
                write_json(directory / "metadata.json", metadata)
        resume = progress.get("chapterId") if isinstance(progress.get("updatedAt"), (int, float)) else None
        public = {key: value for key, value in metadata.items() if key != "contentHash"}
        return {
            **public, "lastReadAt": progress.get("updatedAt"), "resumeChapterId": resume,
            "progress": progress_summary(progress, contents, metadata.get("pageCount")),
            "sourceUrl": f"/api/library/{directory.name}/original",
            "viewUrl": f"/api/library/{directory.name}/view" if metadata["format"] == "PDF" else None,
        }

    def matching(digest):
        for directory, metadata in entries():
            existing_hash = metadata.get("contentHash")
            if not existing_hash:
                try:
                    existing_hash = file_digest(original_path(directory, metadata))
                except OSError:
                    continue
                metadata["contentHash"] = existing_hash
                write_json(directory / "metadata.json", metadata)
            if existing_hash == digest:
                return summary(directory, metadata)
        return None

    def convert(source, staging, book_id, filename, digest, origin):
        try:
            result = subprocess.run(
                [sys.executable, str(Path(__file__).with_name("import_book.py")),
                 str(source), str(staging), book_id, filename],
                capture_output=True, text=True, timeout=300,
            )
        except subprocess.TimeoutExpired:
            raise HTTPException(422, "This book took too long to import. Try a smaller file.")
        if result.returncode:
            error = result.stderr.strip()
            if error.startswith("Traceback") or not error:
                print(f"[library] import failed: {error}", flush=True)
                raise HTTPException(422, "The book could not be converted.")
            raise HTTPException(422, error[:300])
        book = read_json(staging / "book.json")
        cover_url = f"/api/library/{book_id}/images/cover.png" if book["hasCover"] else None
        return {
            "id": book_id, "title": book["title"], "authors": book["authors"],
            "format": book["format"], "pageCount": book["pageCount"], "chapterCount": book["chapterCount"],
            "imageOnlyPages": book["imageOnlyPages"], "coverUrl": cover_url, "fileName": filename,
            "startChapterId": book["startChapterId"], "contents": chapter_preview(book["chapters"]),
            "origin": origin, "contentHash": digest, "addedAt": int(time.time() * 1000),
        }

    def register(source, staging, filename, origin, digest=None):
        validate_source(source)
        digest = digest or file_digest(source)
        if digest == builtin_digest():
            builtin = builtin_summary()
            if builtin:
                return builtin
        with lock:
            existing = matching(digest)
            if existing:
                return existing
        book_id = uuid4().hex
        metadata = convert(source, staging, book_id, filename, digest, origin)
        with lock:
            existing = matching(digest)
            if existing:
                return existing
            directory = root / book_id
            write_json(staging / "metadata.json", metadata)
            staging.rename(directory)
            result = summary(directory, metadata)
            if on_books_changed:
                try:
                    on_books_changed()
                except Exception:
                    pass
            return result

    def scan_folder(paths):
        nonlocal scanning, folder_errors
        errors = []
        try:
            for path in paths:
                try:
                    validate_source(path)
                    digest = file_digest(path)
                    if digest == builtin_digest():
                        continue
                    with lock:
                        if digest in (read_json(ignored_path, []) or []) or matching(digest):
                            continue
                    staging = Path(tempfile.mkdtemp(prefix=".scan-", dir=root))
                    try:
                        source = staging / f"original{path.suffix.lower()}"
                        shutil.copyfile(path, source)
                        if file_digest(source) != digest:
                            raise HTTPException(409, "The file changed during the scan. Try scanning again.")
                        register(source, staging, path.name, "folder", digest)
                    finally:
                        if staging.exists():
                            shutil.rmtree(staging)
                except HTTPException as error:
                    errors.append({"fileName": path.name, "message": error.detail})
                except OSError:
                    errors.append({"fileName": path.name, "message": "The file could not be read."})
        finally:
            with lock:
                folder_errors = errors
                scanning = False

    def scan_if_changed(force=False):
        nonlocal scanning, folder_snapshot, folder_errors
        with lock:
            if scanning:
                return
            try:
                discovered = {}
                for path in sorted(books_folder.iterdir()):
                    if (path.suffix.lower() in BOOK_EXTENSIONS and not path.name.startswith(".")
                            and not path.is_symlink() and path.is_file()):
                        stat = path.stat()
                        discovered[path] = (stat.st_ino, stat.st_size, stat.st_mtime_ns)
            except OSError:
                folder_errors = [{"fileName": books_folder.name, "message": "The books folder could not be read."}]
                return
            if not force and discovered == folder_snapshot:
                return
            folder_snapshot = discovered
            scanning = True
            threading.Thread(target=scan_folder, args=(tuple(discovered),), name="books-folder-scan", daemon=True).start()

    @router.get("")
    def get_library():
        scan_if_changed()
        builtin = builtin_summary()
        with lock:
            books = [summary(directory, metadata) for directory, metadata in entries()]
            return {
                "books": ([builtin] if builtin else []) + books,
                "folder": {"syncing": scanning, "errors": folder_errors, "name": books_folder.name},
            }

    @router.post("/sync", status_code=202)
    def sync_folder():
        scan_if_changed(force=True)
        return {"ok": True}

    @router.post("", status_code=201)
    async def import_book(request: Request, filename: str = Query(min_length=1, max_length=255)):
        if request.headers.get("content-type") != "application/octet-stream":
            raise HTTPException(415, "Choose a PDF or EPUB file from the bookshelf.")
        filename = Path(filename.replace("\\", "/")).name
        extension = Path(filename).suffix.lower()
        if extension not in BOOK_EXTENSIONS:
            raise HTTPException(415, "Choose a PDF or EPUB file.")
        if int(request.headers.get("content-length", "0")) > MAX_UPLOAD:
            raise HTTPException(413, "Choose a file under 150 MB.")
        staging = Path(tempfile.mkdtemp(prefix=".import-", dir=root))
        try:
            source = staging / f"original{extension}"
            received = 0
            with source.open("wb") as output:
                async for chunk in request.stream():
                    received += len(chunk)
                    if received > MAX_UPLOAD:
                        raise HTTPException(413, "Choose a file under 150 MB.")
                    output.write(chunk)
            return await run_in_threadpool(register, source, staging, filename, "upload")
        except ClientDisconnect:
            raise HTTPException(400, "The upload was interrupted.")
        finally:
            if staging.exists():
                shutil.rmtree(staging)

    @router.get("/{book_id}/book")
    def get_book(book_id: str):
        with lock:
            directory = directory_for(book_id)
            metadata = read_json(directory / "metadata.json")
            book = read_json(directory / "book.json")
            if book is None or metadata is None:
                raise HTTPException(404, "Reader content could not be loaded.")
            return {**book, **summary(directory, metadata)}

    @router.get("/{book_id}/progress")
    def get_progress(book_id: str):
        with lock:
            return read_json(directory_for(book_id) / "progress.json", {}) or {}

    @router.post("/{book_id}/progress")
    def save_progress(book_id: str, progress: dict):
        with lock:
            path = directory_for(book_id) / "progress.json"
            current = read_json(path, {}) or {}
            timestamp = progress.get("updatedAt")
            previous = current.get("updatedAt")
            if isinstance(timestamp, (int, float)) and isinstance(previous, (int, float)) and timestamp < previous:
                return {"ok": True}
            write_json(path, progress)
        return {"ok": True}

    @router.patch("/{book_id}")
    def edit_book(book_id: str, changes: dict):
        title = changes.get("title")
        authors = changes.get("authors", "")
        subtitle = changes.get("subtitle", "")
        if not isinstance(title, str) or not title.strip() or len(title) > 200:
            raise HTTPException(422, "Enter a title between 1 and 200 characters.")
        if not isinstance(authors, str) or len(authors) > 200:
            raise HTTPException(422, "Enter an author name of up to 200 characters.")
        if not isinstance(subtitle, str) or len(subtitle) > 200:
            raise HTTPException(422, "Enter a subtitle of up to 200 characters.")
        with lock:
            directory = directory_for(book_id)
            metadata = read_json(directory / "metadata.json")
            metadata.update(title=title.strip(), authors=authors.strip(), subtitle=subtitle.strip())
            write_json(directory / "metadata.json", metadata)
            return summary(directory, metadata)

    @router.delete("/{book_id}", status_code=204)
    def remove_book(book_id: str):
        with lock:
            directory = directory_for(book_id)
            metadata = read_json(directory / "metadata.json")
            digest = metadata.get("contentHash") or file_digest(original_path(directory, metadata))
            ignored = set(read_json(ignored_path, []) or [])
            ignored.add(digest)
            write_json(ignored_path, sorted(ignored))
            removed = directory.rename(root / f".removed-{book_id}")
        shutil.rmtree(removed)

    @router.get("/{book_id}/images/{filename}")
    def get_image(book_id: str, filename: str):
        if not re.fullmatch(r"(?:cover|page-[0-9]+(?:-image-[0-9]+)?)\.png", filename):
            raise HTTPException(404)
        path = directory_for(book_id) / "images" / filename
        if not path.is_file():
            raise HTTPException(404)
        return FileResponse(path, media_type="image/png")

    @router.get("/{book_id}/original")
    def get_original(book_id: str):
        directory = directory_for(book_id)
        metadata = read_json(directory / "metadata.json")
        return FileResponse(original_path(directory, metadata), filename=metadata["fileName"])

    @router.get("/{book_id}/view")
    def view_pdf(book_id: str):
        directory = directory_for(book_id)
        metadata = read_json(directory / "metadata.json")
        if metadata["format"] != "PDF":
            raise HTTPException(404)
        return FileResponse(original_path(directory, metadata), media_type="application/pdf",
                            filename=metadata["fileName"], content_disposition_type="inline")

    return router
