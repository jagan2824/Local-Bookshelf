# Local Bookshelf

A self-hosted, local-first React reading website for PDF and EPUB books. Drop your books into `books/`, run the app, and Local Bookshelf converts them into a browsable library with a chapter reader, reading progress, themes, quizzes, and offline read-aloud narration powered by Kokoro TTS.

Everything stays on your machine. Your books, converted data, downloaded voice model, and progress are ignored by Git.

## Description

**Local Bookshelf** is a standalone, local-first web application that turns a folder of PDF and EPUB books into a personal reading website. It combines a React bookshelf and reader interface with a FastAPI backend that extracts chapters, figures, tables, and covers from your books, tracks reading progress and quizzes, and generates offline read-aloud audio with Kokoro TTS. It is designed for readers who want the convenience of a modern reading app without uploading their library to a cloud service.

## About

This project is for anyone who wants to read and listen to their own book collection locally:

- **Single-command setup** — clone the repo, drop books into `books/`, and run `./run.sh`.
- **Automatic conversion** — PDFs and EPUBs are converted into structured chapter data when the library is opened.
- **Read-aloud built in** — Kokoro TTS is downloaded on first run, and narration is generated automatically in the background. Saved audio plays from disk; the browser voice is a fallback.
- **Modern reading UI** — 8 themes, progress bars, pages left, chapters completed, reading time estimates, bookmarks, search, and a finished-books filter.
- **Private by design** — books, audio, model weights, and reading history stay on your machine and are excluded from version control.

## License

Released under the [MIT License](LICENSE). You are free to use, modify, and distribute this project with attribution.

## Quick start (fresh clone)

Requirements:

- Python 3.10+ (3.12 recommended)
- Node.js 20.19+ (22.12+ recommended) with npm
- Internet access on the first run (to install packages and download the Kokoro voice)
- Optional: `uv` for faster Python installs

```bash
git clone https://github.com/jagan2824/Local-Bookshelf.git
cd Local-Bookshelf

# Put your PDF or EPUB files in books/
cp ~/Downloads/my-book.pdf books/

./run.sh
```

Open <http://127.0.0.1:8791>.

On the first run, `run.sh` automatically:

1. Creates `.bookshelf-venv/` and installs Python dependencies.
2. Installs frontend dependencies and builds the React app in `web/dist/`.
3. Installs local Kokoro TTS dependencies and downloads the Kokoro-82M model to `models/kokoro/` (~300 MB, plus PyTorch if needed).
4. Starts the FastAPI server.

When the bookshelf page opens, any PDF/EPUB in `books/` is automatically imported and converted into chapter data under `data/library/`. If Kokoro is configured, narration is generated automatically in the background so the **Read aloud** button can play saved audio. While audio is generating, the browser's on-device voice is used as a fallback.

### What gets ignored

The repository contains only source code. The following are in `.gitignore` and created locally:

- `books/*` — your PDF/EPUB files (the empty `books/.gitkeep` is kept)
- `data/` — converted chapters, covers, quizzes, progress, audio, and library index
- `models/` — downloaded Kokoro and optional Qwen3-TTS weights
- `.bookshelf-venv/`, `web/node_modules/`, `web/dist/`, `__pycache__/`

## Features

- **React 18 + Vite + TypeScript** library site with FastAPI backend.
- **Automatic library discovery**: drop PDF/EPUB files in `books/`, or use **Add book** in the UI.
- **Reader**: chapter navigation, in-chapter search, code blocks, tables, figures, bookmarks, saved progress, and original PDF download/view.
- **8 reading themes**: Light, Dark, Sepia, Midnight, Ocean, Forest, Rose, and High Contrast — shared across the shelf, settings, and reader.
- **Rich progress stats**: overall progress bar, pages read/left, chapters completed, estimated reading time left, total reading time, bookmarks, and finished filter.
- **Offline narration**: Kokoro chapter audio with percentage generated in Settings, per-book and overall progress, live block progress, and FLAC downloads. Read aloud supports saved audio, live Qwen3-TTS if installed, or the browser's built-in speech voice.
- **Learning quizzes** for the included reading format (when quiz data exists in `data/quizzes/`).
- **Ubuntu desktop mode**: `./install-desktop.sh` creates an app-menu launcher after initial setup.

## Reading workflow

1. Add books to `books/` (or click **Add book**).
2. Open the shelf and click a cover to read.
3. Open **Settings** to switch themes, check reading/narration progress, or manage audio generation.

### Read-aloud shortcuts

- `Space` — pass to the next sentence while listening
- `Shift+Space` — go back one sentence
- `P` — start read-aloud or toggle play/pause
- `J` — jump/scroll to the paragraph currently being read aloud
- `Ctrl/⌘+K` — search in chapter
- `?` — open the shortcut guide
- `Esc` — close dialogs or panels

The floating player also has a **Jump to current paragraph** button. Auto-scroll to the sentence being read aloud is always on while listening.

## Configuration

| Environment variable | Default | Purpose |
|---|---|---|
| `READER_PORT` | `8791` | Server port |
| `READER_DATA_DIR` | `./data` | Converted books, covers, progress, audio |
| `READER_BOOKS_DIR` | `./books` | Folder watched for PDF/EPUB files |
| `READER_KOKORO_MODEL` | `./models/kokoro` | Local Kokoro model directory |
| `READER_SKIP_NARRATION` | `0` | Set to `1` to skip automatic Kokoro setup |
| `READER_AUTO_NARRATION` | `1` | Set to `0` to disable automatic narration queueing |
| `READER_TTS_MODEL` | `./models/qwen3-tts-0.6b` | Optional live Qwen3-TTS model directory |

Manual voice setup is also available:

```bash
./setup-narration.sh
```

Stored data lives in `data/`; back it up to keep your library, bookmarks, quizzes, and reading history. Removing a book from the shelf keeps the original file in `books/`.

## Project layout

```
Local-Bookshelf/
├─ run.sh                  start the server (auto-installs deps + Kokoro on first run)
├─ setup-narration.sh      install dependencies and download Kokoro-82M
├─ server.py               FastAPI backend: library, book API, themes, progress, TTS
├─ library.py              PDF/EPUB folder scanning, imports, progress summaries
├─ import_book.py          PDF/EPUB → structured chapter JSON converter
├─ narration.py            resumable Kokoro narration queue and audio renderer
├─ requirements.txt        core Python dependencies
├─ requirements-narration.txt  Kokoro narration dependencies
├─ desktop/launch.sh       Ubuntu desktop window launcher
├─ install-desktop.sh      install desktop shortcut/icon
├─ web/                    React + Vite + TypeScript frontend
└─ books/                  put your own PDF/EPUB books here (ignored by Git)
```
