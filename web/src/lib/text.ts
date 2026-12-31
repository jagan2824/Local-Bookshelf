import type { AudioManifest } from '../types';

export interface TtsUnit {
  index: number;
  text: string;
  blockId: string | null;
  el: HTMLElement;
  start: number;
  end: number;
  /** 'manifest' = pre-generated block audio on disk; 'live' = synthesize on demand via /api/tts */
  kind?: 'manifest' | 'live';
  engine?: string;
  file?: string;
  segStart?: number;
  segEnd?: number;
  raw?: string;
}

export function stripTags(html: string): string {
  const d = document.createElement('div');
  d.innerHTML = html || '';
  return (d.textContent || '').replace(/\s+/g, ' ').trim();
}

export function countWords(s: string): number {
  const m = s.match(/[A-Za-z0-9\u00C0-\u024F\u2019'’-]+/g);
  return m ? m.length : 0;
}

export function fmtMinutes(words: number): string {
  const mins = Math.max(1, Math.round(words / 230));
  return `${mins} min read`;
}

export function fmtDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m} min`;
  return `${s}s`;
}

export function clamp(n: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, n));
}

/** Split an over-long sentence at commas / spaces into chunks <= maxLen. */
function splitLongSentence(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const out: string[] = [];
  const pieces = text.split(/(?<=[,;:])\s+/);
  let buf = '';
  for (const p of pieces) {
    if (!buf) buf = p;
    else if (buf.length + 1 + p.length <= maxLen) buf += ' ' + p;
    else {
      out.push(buf);
      buf = p;
    }
  }
  if (buf) out.push(buf);
  const final: string[] = [];
  for (const p of out) {
    let rest = p;
    while (rest.length > maxLen) {
      let cut = rest.lastIndexOf(' ', maxLen);
      if (cut < maxLen * 0.5) cut = maxLen;
      final.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) final.push(rest);
  }
  return final;
}

/**
 * Build the ordered list of TTS units (sentences) from the rendered article.
 * Uses each block's raw textContent so we can map sentences back to DOM ranges
 * for the CSS Custom Highlight API.
 */
export function buildTtsUnits(article: HTMLElement): TtsUnit[] {
  const selector = 'p, h2, h3, h4, li, dt, figcaption';
  const candidates = Array.from(article.querySelectorAll<HTMLElement>(selector));
  const els = candidates.filter((el) => {
    if (el.closest('pre, table, .example-tag, .tts-skip, .codeblock')) return false;
    // skip container elements that contain other candidate blocks
    const inner = el.querySelector(selector);
    if (inner) return false;
    const txt = (el.textContent || '').trim();
    return txt.length > 1;
  });

  const units: TtsUnit[] = [];
  let segmenter: any = null;
  try {
    segmenter = new (Intl as any).Segmenter('en', { granularity: 'sentence' });
  } catch {
    segmenter = null;
  }

  for (const el of els) {
    const raw = el.textContent || '';
    if (!raw.trim()) continue;
    const blockId = el.closest('[data-bid]')?.getAttribute('data-bid') || null;
    const segs: { s: number; e: number }[] = [];
    if (segmenter) {
      for (const seg of segmenter.segment(raw)) {
        segs.push({ s: seg.index, e: seg.index + seg.segment.length });
      }
    } else {
      // fallback: split on [.!?] followed by whitespace
      const re = /[^.!?]+[.!?]*\s*/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw))) segs.push({ s: m.index, e: m.index + m[0].length });
    }

    for (const seg of segs) {
      // trim whitespace of the raw span
      let s = seg.s;
      let e = seg.e;
      while (s < e && /\s/.test(raw[s])) s++;
      while (e > s && /\s/.test(raw[e - 1])) e--;
      if (e - s < 2) continue;
      const segText = raw.slice(s, e);
      if (/^[^A-Za-z0-9]+$/.test(segText)) continue;
      const chunks = splitLongSentence(segText, 240);
      let cursor = 0;
      for (const chunk of chunks) {
        const cleaned = chunk.replace(/\s+/g, ' ').trim();
        if (!cleaned) continue;
        // locate this chunk sequentially inside the segment (preserving offsets)
        let rel = raw.indexOf(chunk, s + cursor);
        if (rel < 0 || rel > e) {
          // fallback: approximate
          rel = s + cursor;
        }
        const cs = rel;
        const ce = Math.min(e, rel + chunk.length);
        cursor = Math.max(cursor, rel - s + chunk.length);
        units.push({
          index: units.length,
          text: cleaned,
          blockId,
          el,
          start: cs,
          end: ce,
        });
      }
    }
  }
  return units;
}

/** Collapse whitespace into single spaces while remembering each char's raw index. */
export function normalizeWithMap(raw: string): { norm: string; map: number[] } {
  let norm = '';
  const map: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      if (!prevSpace && norm.length > 0) {
        norm += ' ';
        map.push(i);
      }
      prevSpace = true;
    } else {
      norm += ch;
      map.push(i);
      prevSpace = false;
    }
  }
  // trim trailing space
  if (norm.endsWith(' ')) {
    norm = norm.slice(0, -1);
    map.pop();
  }
  return { norm, map };
}

/**
 * Build the chapter's playback units, preferring the pre-generated per-block audio manifest
 * (instant playback, sentence timings baked in) and falling back to live DOM sentences.
 */
export function buildTtsUnitsWithManifest(article: HTMLElement, manifest: AudioManifest | null): TtsUnit[] {
  const domUnits = buildTtsUnits(article);
  if (!manifest || !manifest.blocks || !manifest.blocks.length) return domUnits;

  const byId = new Map(manifest.blocks.map((b) => [b.id, b]));
  const out: TtsUnit[] = [];
  const topBlocks = Array.from(article.querySelectorAll<HTMLElement>('.prose > [data-bid]'));
  const seenBlocks = new Set<string>();
  for (const blockEl of topBlocks) {
    const bid = blockEl.dataset.bid || '';
    if (!bid) continue;
    seenBlocks.add(bid);
    const mb = byId.get(bid);
    if (mb && mb.segments && mb.segments.length) {
      const rawText = blockEl.textContent || '';
      const { norm, map } = normalizeWithMap(rawText);
      let cursor = 0;
      for (const seg of mb.segments) {
        const q = normalizeWithMap(seg.raw || seg.text).norm;
        if (!q) continue;
        let found = norm.indexOf(q, cursor);
        let startRaw = 0;
        let endRaw = 0;
        if (found >= 0) {
          startRaw = map[found];
          endRaw = map[found + q.length - 1] + 1;
          cursor = found + q.length;
        } else {
          found = norm.indexOf(q);
          if (found >= 0) {
            startRaw = map[found];
            endRaw = map[found + q.length - 1] + 1;
          }
        }
        out.push({
          index: out.length,
          text: seg.text,
          raw: seg.raw || seg.text,
          blockId: bid,
          el: blockEl,
          start: startRaw,
          end: endRaw,
          kind: 'manifest',
          engine: manifest.engine,
          file: mb.file,
          segStart: seg.start,
          segEnd: seg.end,
        });
      }
    } else {
      for (const u of domUnits) {
        if (u.blockId === bid) {
          out.push({ ...u, index: out.length, kind: 'live' });
        }
      }
    }
  }
  // any DOM units not tied to a top-level block (shouldn't normally happen)
  for (const u of domUnits) {
    if (!u.blockId || !seenBlocks.has(u.blockId)) {
      out.push({ ...u, index: out.length, kind: 'live' });
    }
  }
  return out;
}

/** Map character offsets inside el's textContent to a DOM Range. */
export function rangeFromOffsets(el: HTMLElement, start: number, end: number): Range | null {
  try {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let pos = 0;
    let startNode: Node | null = null;
    let startOff = 0;
    let endNode: Node | null = null;
    let endOff = 0;
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const len = (node.nodeValue || '').length;
      if (startNode === null && start < pos + len) {
        startNode = node;
        startOff = Math.max(0, start - pos);
      }
      if (endNode === null && end <= pos + len) {
        const off = end - pos;
        if (off > 0 || startNode !== null) {
          endNode = node;
          endOff = Math.max(0, off);
          break;
        }
      }
      pos += len;
    }
    if (!startNode || !endNode) return null;
    const range = document.createRange();
    range.setStart(startNode, startOff);
    range.setEnd(endNode, endOff);
    return range;
  } catch {
    return null;
  }
}

export function snippetAround(text: string, query: string, radius = 60): { before: string; match: string; after: string } | null {
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0) return null;
  const s = Math.max(0, i - radius);
  const e = Math.min(text.length, i + query.length + radius);
  return {
    before: (s > 0 ? '…' : '') + text.slice(s, i),
    match: text.slice(i, i + query.length),
    after: text.slice(i + query.length, e) + (e < text.length ? '…' : ''),
  };
}
