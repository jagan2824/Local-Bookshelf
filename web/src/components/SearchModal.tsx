import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, X } from 'lucide-react';
import type { SearchItem } from '../types';
import { snippetAround } from '../lib/text';

interface Props {
  open: boolean;
  onClose: () => void;
  items: SearchItem[];
  onPick: (item: SearchItem) => void;
  placeholder?: string;
}

export function SearchModal({ open, onClose, items, onPick, placeholder }: Props) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  const results = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (query.length < 2) return [];
    const out: { item: SearchItem; snip: { before: string; match: string; after: string } }[] = [];
    for (const it of items) {
      // match any term (all terms must match)
      const terms = query.split(/\s+/).filter(Boolean);
      const textLower = it.text.toLowerCase();
      if (!terms.every((t) => textLower.includes(t))) continue;
      const snip = snippetAround(it.text, terms[0]);
      if (snip) out.push({ item: it, snip });
      if (out.length >= 60) break;
    }
    return out;
  }, [q, items]);

  useEffect(() => {
    setSel(0);
  }, [q]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSel((s) => Math.min(results.length - 1, s + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSel((s) => Math.max(0, s - 1));
      } else if (e.key === 'Enter' && results[sel]) {
        e.preventDefault();
        onPick(results[sel].item);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, results, sel, onPick, onClose]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-idx="${sel}"]`);
    if (el) (el as HTMLElement).scrollIntoView({ block: 'nearest' });
  }, [sel]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="search-modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Search in chapter">
        <div className="search-input-row">
          <Search size={18} />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={placeholder || 'Search this chapter…'}
            spellCheck={false}
            autoComplete="off"
          />
          <button className="icon-btn subtle" onClick={onClose} aria-label="Close search">
            <X size={16} />
          </button>
        </div>
        <div className="search-results" ref={listRef}>
          {q.trim().length < 2 && (
            <div className="search-hint">
              Type at least two characters to search every paragraph, heading, list and callout in this chapter.
            </div>
          )}
          {q.trim().length >= 2 && results.length === 0 && (
            <div className="search-hint">No matches for “{q.trim()}” in this chapter.</div>
          )}
          {results.map((r, i) => (
            <button
              key={`${r.item.blockId}-${i}`}
              data-idx={i}
              className={`search-result ${i === sel ? 'sel' : ''}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => {
                onPick(r.item);
                onClose();
              }}
            >
              <div className="sr-head">
                <span className="sr-sec">{r.item.heading || 'Chapter 1'}</span>
                {i === sel && (
                  <span className="sr-enter">
                    <CornerDownLeft size={11} /> jump
                  </span>
                )}
              </div>
              <div className="sr-snip">
                {r.snip.before}
                <mark>{r.snip.match}</mark>
                {r.snip.after}
              </div>
            </button>
          ))}
        </div>
        <div className="search-foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>↵</kbd> jump to paragraph
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
