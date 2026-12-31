"""Convert a PDF or EPUB into the reader's chapter and block format."""
import argparse
import json
import math
import re
from collections import defaultdict
from html import escape
from pathlib import Path

import pymupdf

CHAPTER = re.compile(r"^Chapter\s+(\d+)\s*[.:–—-]\s*(.+)$", re.IGNORECASE)
BACK_MATTER = re.compile(r"^(appendix\b|acknowledg|about the authors?|bibliography|index$)", re.IGNORECASE)
FRONT_MATTER = re.compile(r"^(preface|foreword|introduction)$", re.IGNORECASE)
MARGIN_NUMBER = re.compile(r"^(?:\d+\s*\|.*|.*\|\s*\d+|\d+)$")


def clean(text):
    return " ".join((text or "").split())


def heading_key(text):
    return re.sub(r"[\W_]+", "", text.casefold())


def save_image(page, path, limit, clip=None, skip_blank=False):
    bounds = clip or page.rect
    if bounds.is_empty:
        return None
    scale = min(2, limit / max(bounds.width, bounds.height))
    pixmap = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), clip=clip, alpha=False)
    if not pixmap.width or not pixmap.height or (skip_blank and pixmap.is_unicolor):
        return None
    pixmap.save(str(path))
    return pixmap.width, pixmap.height


def text_from_block(item):
    lines = ["".join(span["text"] for span in line["spans"]) for line in item["lines"]]
    return clean(join_lines(lines))


def join_lines(lines):
    return re.sub(r"[\u00ad\u2010]\s+(?=[^\W\d_])", "", " ".join(lines))


def code_from_block(item):
    spans = [span for line in item["lines"] for span in line["spans"] if span["text"].strip()]
    if not spans or not all(span["flags"] & pymupdf.TEXT_FONT_MONOSPACED for span in spans):
        return None
    origin = min(span["origin"][0] for span in spans)
    lines = []
    for line in item["lines"]:
        first = next((span for span in line["spans"] if span["text"].strip()), None)
        if first is None:
            lines.append("")
            continue
        indent = max(0, round((first["origin"][0] - origin) / max(1, first["size"] * 0.6)))
        text = "".join(span["text"] for span in line["spans"]).strip()
        lines.append(" " * indent + text)
    return "\n".join(lines)


def inline_from_block(item):
    lines = []
    for line in item["lines"]:
        spans = []
        for span in line["spans"]:
            content = escape(span["text"])
            if content.strip():
                if span["flags"] & pymupdf.TEXT_FONT_MONOSPACED:
                    content = f"<code>{content}</code>"
                elif span["flags"] & pymupdf.TEXT_FONT_ITALIC:
                    content = f"<em>{content}</em>"
                elif span["flags"] & pymupdf.TEXT_FONT_BOLD:
                    content = f"<strong>{content}</strong>"
            spans.append(content)
        lines.append("".join(spans))
    return join_lines(lines)


def opening_title_blocks(text_blocks, opening):
    if not opening or not opening["number"] or not text_blocks:
        return set()
    first = heading_key(text_from_block(text_blocks[0]))
    if first != heading_key(f"Chapter {opening['number']}"):
        return set()
    title = heading_key(opening["title"])
    joined = ""
    for index, item in enumerate(text_blocks[1:5], 1):
        joined += heading_key(text_from_block(item))
        if joined == title:
            return set(range(index + 1))
        if not title.startswith(joined):
            break
    return set()


def read_page(page, headings, images, book_id, chapter, opening=False):
    page_number = page.number + 1
    flags = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES
    text_blocks = page.get_text("dict", sort=True, flags=flags)["blocks"]
    pending = {heading_key(label): (label, level, y) for label, level, y in headings}
    blocks = []
    has_text = False
    title_blocks = opening_title_blocks(text_blocks, chapter if opening else None)
    for index, item in enumerate(text_blocks):
        text = text_from_block(item)
        if not text:
            continue
        box = item["bbox"]
        in_margin = box[3] < 47 or box[1] > page.rect.height - 57
        running_title = in_margin and bool(re.fullmatch(re.escape(chapter["title"]) + r"\s+\d+", text))
        if in_margin and (MARGIN_NUMBER.fullmatch(text) or running_title):
            continue
        has_text = True
        repeats_title = (not opening and page_number <= chapter["start_page"] + 2
                         and box[1] < page.rect.height * 0.4 and heading_key(text) == heading_key(chapter["title"]))
        if index in title_blocks or repeats_title:
            continue
        heading = pending.pop(heading_key(text), None)
        if heading:
            label, level, _y = heading
            blocks.append((box, {"t": f"h{level}", "html": escape(label), "text": label}))
            continue
        code = code_from_block(item)
        if code:
            if blocks and blocks[-1][1]["t"] == "code" and box[1] - blocks[-1][0][3] < 24:
                last_box, last_code = blocks[-1]
                last_code["text"] += "\n" + code
                blocks[-1] = ((last_box[0], last_box[1], max(last_box[2], box[2]), box[3]), last_code)
            else:
                blocks.append((box, {"t": "code", "text": code}))
        else:
            blocks.append((box, {"t": "p", "html": inline_from_block(item), "text": text}))

    for label, level, y in pending.values():
        top = y if math.isfinite(y) and 0 < y < page.rect.height else 0
        blocks.append(((0, top, 0, top), {"t": f"h{level}", "text": label, "html": escape(label)}))

    if not has_text:
        clips = [(page.rect, f"page-{page_number}.png", f"Page {page_number}")]
    else:
        clips = []
        seen = set()
        for item in page.get_image_info():
            box = pymupdf.Rect(item["bbox"]) & page.rect
            if box.width < 36 or box.height < 34 or tuple(box) in seen:
                continue
            seen.add(tuple(box))
            filename = f"page-{page_number}-image-{len(clips) + 1}.png"
            clips.append((box, filename, f"Figure on page {page_number}"))
    for box, filename, description in clips:
        dimensions = save_image(page, images / filename, 1400, box, skip_blank=not has_text)
        if dimensions:
            blocks.append((tuple(box), {
                "t": "figure",
                "src": f"api/library/{book_id}/images/{filename}",
                "caption": description,
                "w": dimensions[0],
                "h": dimensions[1],
            }))
    blocks.sort(key=lambda entry: (round(entry[0][1] / 8), entry[0][0]))
    organized = []
    for _, block in blocks:
        if block["t"] == "p" and block["text"].startswith("• "):
            item = block["html"].replace("•", "", 1).lstrip()
            if organized and organized[-1]["t"] == "ul":
                organized[-1]["items"].append(item)
            else:
                organized.append({"t": "ul", "items": [item]})
        else:
            organized.append(block)
    return organized, has_text


def chapter_plan(document, title):
    outline = [(level, clean(label), page, dest) for level, label, page, dest in document.get_toc(simple=False)
               if clean(label) and 1 <= page <= len(document)]
    numbered = {index: match for index, (_, label, _, _) in enumerate(outline)
                if (match := CHAPTER.match(label))}
    if not outline:
        chunks = range(1, len(document) + 1, 15)
        return {page: {
            "title": f"Pages {page}–{min(page + 14, len(document))}" if len(document) > 15 else title,
            "number": str(index), "part": "", "section": "chapter",
        } for index, page in enumerate(chunks, 1)}, {}, None

    first_chapter = min(numbered, default=len(outline))
    last_chapter = max(numbered, default=-1)
    root = min(level for level, _, _, _ in outline)
    top_level = min((outline[index][0] for index in numbered), default=root)
    chapters = {}
    sections = defaultdict(list)
    part = ""
    current_depth = root
    start_page = None
    for index, (level, label, page, destination) in enumerate(outline):
        if re.match(r"^Part\s+", label, re.IGNORECASE) and level < top_level:
            part = label
            continue
        chapter = numbered.get(index)
        section = None
        if chapter:
            section = "chapter"
            if start_page is None:
                start_page = page
        elif not numbered and level == root:
            section = "chapter"
        elif level <= top_level and index < first_chapter and FRONT_MATTER.match(label):
            section = "front"
        elif level <= top_level and index > last_chapter and BACK_MATTER.match(label):
            section = "back"
        if section and page not in chapters:
            chapters[page] = {
                "title": chapter[2] if chapter else label,
                "number": chapter[1] if chapter else str(len(chapters) + 1) if not numbered else "",
                "part": part if section == "chapter" else "",
                "section": section,
            }
            current_depth = level
        elif level > current_depth and not chapter:
            position = destination.get("to")
            sections[page].append((label, min(4, level - current_depth + 1), position.y if position else 0))
    if 1 not in chapters:
        chapters[1] = {"title": "Front matter", "number": "", "part": "", "section": "front"}
    return chapters, sections, start_page


def convert(source, directory, book_id, filename):
    with pymupdf.open(str(source)) as document:
        if document.needs_pass:
            raise ValueError("This book is password-protected. Upload an unlocked copy.")
        if not 1 <= len(document) <= 2500:
            raise ValueError("Books must have between 1 and 2,500 pages.")
        is_epub = source.suffix == ".epub"
        if is_epub:
            document.layout(width=540, height=760, fontsize=14)
            if not 1 <= len(document) <= 2500:
                raise ValueError("This EPUB exceeds 2,500 pages at the reader’s layout size.")
        elif not document.is_pdf:
            raise ValueError("Choose a valid PDF file.")

        metadata = document.metadata or {}
        stem = clean(Path(filename).stem)
        named_authors = re.search(r"\s+\(([^()]{2,120})\)$", stem)
        title = clean(metadata.get("title"))[:200] or (stem[:named_authors.start()] if named_authors else stem)[:200] or "Untitled book"
        authors = clean(metadata.get("author")) or (named_authors[1] if named_authors else "")
        chapter_titles, sections, start_page = chapter_plan(document, title)
        images = directory / "images"
        images.mkdir()
        cover = save_image(document[0], images / "cover.png", 680)
        chapters = []
        start_chapter_id = None
        image_only_pages = 0
        for page in document:
            number = page.number + 1
            if number in chapter_titles:
                chapter = {"id": f"ch{len(chapters) + 1}", **chapter_titles[number], "start_page": number, "blocks": []}
                chapters.append(chapter)
                if number == start_page:
                    start_chapter_id = chapter["id"]
            chapter = chapters[-1]
            chapter["end_page"] = number
            opening = chapter["start_page"] == number
            if opening:
                chapter["start_label"] = page.get_label()
            chapter["end_label"] = page.get_label()
            page_blocks, has_text = read_page(page, sections.get(number, ()), images, book_id, chapter, opening)
            if not has_text and any(block["t"] == "figure" for block in page_blocks):
                image_only_pages += 1
            blocks = chapter["blocks"]
            for block in page_blocks:
                block["id"] = f"{chapter['id']}-b{len(blocks) + 1}"
                blocks.append(block)

        if not any(chapter["blocks"] for chapter in chapters):
            raise ValueError("This file contains no visible pages or text.")
        book = {
            "title": title,
            "authors": authors[:200],
            "format": "EPUB" if is_epub else "PDF",
            "pageCount": len(document),
            "chapterCount": sum(chapter["section"] == "chapter" for chapter in chapters) or len(chapters),
            "startChapterId": start_chapter_id or chapters[0]["id"],
            "imageOnlyPages": image_only_pages,
            "hasCover": bool(cover),
            "chapters": chapters,
        }
        (directory / "book.json").write_text(json.dumps(book, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("book_id")
    parser.add_argument("filename")
    args = parser.parse_args()
    try:
        convert(args.source, args.directory, args.book_id, args.filename)
    except ValueError as error:
        parser.exit(1, f"{error}\n")
    except (pymupdf.FileDataError, RuntimeError):
        parser.exit(1, "The file could not be read. Choose a valid, unlocked PDF or EPUB.\n")
