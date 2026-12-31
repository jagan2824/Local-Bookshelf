import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  CheckCircle2,
  FileText,
  Headphones,
  LoaderCircle,
  Play,
  X,
} from 'lucide-react';
import {
  beaconProgress,
  BUILTIN_BOOK,
  fetchBook,
  fetchNarration,
  fetchProgress,
  fetchQuizProgress,
  fetchQuizzes,
  readerUrl,
  saveProgress,
  saveQuizProgress,
} from './api';
import type {
  Block,
  Book,
  Bookmark as BookmarkType,
  Chapter,
  ProgressState,
  Quiz,
  QuizProgress,
  QuizRecord,
  ReadingStats,
  SearchItem,
  SectionInfo,
  Settings,
} from './types';
import { BlockView } from './components/Blocks';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { SearchModal } from './components/SearchModal';
import { TtsPlayer } from './components/TtsPlayer';
import { SettingsPanel } from './components/SettingsPanel';
import { ShortcutHelp } from './components/ShortcutHelp';
import { VideoExplainerCard, VideoModal } from './components/VideoExplainer';
import { QuizDashboard, QuizSection } from './components/Quiz';
import type { QuizAttempt } from './components/Quiz';
import { useTts } from './hooks/useTts';
import { useAppearance } from './appearance';
import { clamp, countWords, fmtDuration, fmtMinutes, stripTags } from './lib/text';
import { nextRecord } from './lib/quiz';

const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  font: 'serif',
  fontSize: 19,
  lineHeight: 1.68,
  width: 690,
  followTts: true,
};

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem('evals-reader-settings');
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

interface ProgRef {
  chapterId: string;
  blockIndex: number;
  furthestIndex: number;
  activeBlockId: string | null;
  percent: number;
  secondsRead: number;
  bookmarks: BookmarkType[];
  readSections: string[];
  unreadSections: string[];
  updatedAt?: number;
  done?: boolean;
  completedAt?: number;
}

function coerceRec(chapterId: string, v: any): ProgRef {
  return {
    chapterId,
    blockIndex: Math.max(0, Number(v?.blockIndex) || 0),
    furthestIndex: Math.max(0, Number(v?.furthestIndex) || 0),
    activeBlockId: v?.activeBlockId || null,
    percent: Math.max(0, Math.min(100, Number(v?.percent) || 0)),
    secondsRead: Math.max(0, Number(v?.secondsRead) || 0),
    bookmarks: Array.isArray(v?.bookmarks) ? v.bookmarks : [],
    readSections: Array.isArray(v?.readSections) ? v.readSections.filter((id: unknown) => typeof id === 'string') : [],
    unreadSections: Array.isArray(v?.unreadSections) ? v.unreadSections.filter((id: unknown) => typeof id === 'string') : [],
    done: !!v?.done,
    completedAt: v?.done && v?.completedAt ? Number(v.completedAt) : undefined,
  };
}

function scrollToEl(el: HTMLElement, behavior: ScrollBehavior = 'smooth', offset = 96) {
  const top = el.getBoundingClientRect().top + window.scrollY - offset;
  window.scrollTo({ top: Math.max(0, top), behavior });
}

/** Character offset of a DOM point (node, offset) inside root.textContent. */
function textOffsetIn(root: HTMLElement, node: Node, offset: number): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let n: Node | null;
  while ((n = walker.nextNode())) {
    const len = (n.nodeValue || '').length;
    if (n === node) return pos + Math.min(Math.max(0, offset), len);
    pos += len;
  }
  return pos;
}

/** Approximate word count of a block from its JSON (used to weight whole-book progress). */
function blockWordCountForProgress(block: Block): number {
  const t = block.t;
  if (t === 'kicker' || t === 'math') return 0;
  if (t === 'code') return countWords(block.text || '');
  if (t === 'p' || t === 'h1' || t === 'h2' || t === 'h3' || t === 'h4' || t === 'h5' || t === 'h6' || t === 'example' || t === 'part' || t === 'blockquote') {
    return countWords(stripTags(block.html || block.text || ''));
  }
  if (t === 'ul' || t === 'ol') {
    let n = 0;
    for (const it of block.items || []) n += countWords(stripTags(String(it)));
    return n;
  }
  if (t === 'dl') {
    let n = 0;
    for (const it of block.items || []) {
      n += countWords(stripTags(it.dt_html || ''));
      for (const d of it.dd || []) n += blockWordCountForProgress(d);
    }
    return n;
  }
  if (t === 'admonition') {
    let n = 0;
    for (const b of block.blocks || []) n += blockWordCountForProgress(b);
    return n;
  }
  if (t === 'figure') return countWords(stripTags(block.caption_html || block.caption || ''));
  if (t === 'table') {
    let n = countWords(stripTags(block.caption_html || block.caption || ''));
    for (const row of block.rows || []) for (const cell of row || []) n += countWords(stripTags(cell.html || ''));
    return n;
  }
  if (t === 'footnotes') {
    let n = 0;
    for (const it of block.items || []) n += countWords(stripTags(it.html || it.text || ''));
    return n;
  }
  return 0;
}

interface BookWeights {
  byChapter: Record<string, { words: number; cum: number[] }>;
  totalWords: number;
}

function computeBookWeights(book: Book | null): BookWeights {
  const byChapter: Record<string, { words: number; cum: number[] }> = {};
  let totalWords = 0;
  for (const c of book?.chapters || []) {
    const cum: number[] = [];
    let acc = 0;
    for (const b of c.blocks || []) {
      acc += blockWordCountForProgress(b);
      cum.push(acc);
    }
    const words = Math.max(1, acc);
    byChapter[c.id] = { words, cum };
    totalWords += words;
  }
  return { byChapter, totalWords: Math.max(1, totalWords) };
}

export default function App({ bookId }: { bookId: string }) {
  const appearance = useAppearance();
  const builtin = bookId === BUILTIN_BOOK;
  const [book, setBook] = useState<Book | null>(null);
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => window.innerWidth > 1100);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; caption: string } | null>(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [activeSecId, setActiveSecId] = useState<string | null>(null);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [bookmarks, setBookmarks] = useState<BookmarkType[]>([]);
  const [readSections, setReadSections] = useState<string[]>([]);
  const [unreadSections, setUnreadSections] = useState<string[]>([]);
  const [searchItems, setSearchItems] = useState<SearchItem[]>([]);
  const [words, setWords] = useState(0);
  const [ready, setReady] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [quizzes, setQuizzes] = useState<Record<string, Quiz>>({});
  const [quizProgress, setQuizProgress] = useState<QuizProgress>({});
  const [dashboardOpen, setDashboardOpen] = useState(false);
  const [pendingQuizScroll, setPendingQuizScroll] = useState<string | null>(null);
  const [audioPercent, setAudioPercent] = useState<number | null>(null);
  const [pendingContinue, setPendingContinue] = useState<string | null>(null);
  const autoStartChapterRef = useRef<string | null>(null);
  const quizProgressRef = useRef<QuizProgress>({});

  const articleRef = useRef<HTMLElement>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const restoredRef = useRef(false);
  const dirtyRef = useRef(false);
  const metaRef = useRef<{ cum: number[]; total: number }>({ cum: [], total: 1 });
  const sectionsRef = useRef<SectionInfo[]>([]);
  const libraryRef = useRef<Record<string, ProgRef>>({});
  const progRef = useRef<ProgRef>({
    chapterId: '',
    blockIndex: 0,
    furthestIndex: 0,
    activeBlockId: null,
    percent: 0,
    secondsRead: 0,
    bookmarks: [],
    readSections: [],
    unreadSections: [],
  });

  const chapters: Chapter[] = book?.chapters || [];
  const chapter: Chapter | null = useMemo(() => {
    if (!chapters.length) return null;
    return chapters.find((c) => c.id === activeChapterId) || chapters[0];
  }, [chapters, activeChapterId]);
  const blocks: Block[] = chapter?.blocks || [];
  const hasText = blocks.some((block) => ['p', 'h2', 'h3', 'h4'].includes(block.t));
  useEffect(() => {
    document.title = book ? `${book.title} | Local Bookshelf` : 'Local Bookshelf';
  }, [book]);
  const bookWeights = useMemo(() => computeBookWeights(book), [book]);
  const hasQuizzes = Object.keys(quizzes).length > 0;

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetchNarration()
        .then((status) => {
          if (!alive) return;
          const entry = status.books.find((item) => item.id === bookId);
          setAudioPercent(entry && entry.sectionsTotal > 0
            ? Math.round((entry.sectionsReady / entry.sectionsTotal) * 100)
            : null);
        })
        .catch(() => {
          /* narration is optional */
        });
    };
    void load();
    const timer = window.setInterval(load, 30000);
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [bookId]);

  const sections: SectionInfo[] = useMemo(() => {
    const out: SectionInfo[] = [];
    blocks.forEach((b, idx) => {
      if (b.t === 'h2' || b.t === 'h3' || b.t === 'h4') {
        out.push({
          blockId: b.id,
          blockIndex: idx,
          level: Number(b.t[1]),
          text: b.text || stripTags(b.html || ''),
        });
      }
    });
    return out;
  }, [blocks]);
  sectionsRef.current = sections;

  const handleNarrationEnd = useCallback(() => {
    if (!book || !chapter) return;
    const index = book.chapters.findIndex((entry) => entry.id === chapter.id);
    const next = book.chapters[index + 1];
    if (!next) return;
    autoStartChapterRef.current = next.id;
    setPendingContinue(next.id);
  }, [book, chapter]);

  const tts = useTts(
    () => articleRef.current,
    () => chapter?.id || null,
    settings.followTts,
    bookId,
    handleNarrationEnd,
  );

  const snapshot = useCallback(() => {
    const by: Record<string, any> = {};
    for (const [k, v] of Object.entries(libraryRef.current)) {
      by[k] = {
        chapterId: v.chapterId,
        blockIndex: v.blockIndex,
        furthestIndex: v.furthestIndex,
        activeBlockId: v.activeBlockId,
        percent: v.percent,
        secondsRead: v.secondsRead,
        bookmarks: v.bookmarks,
        readSections: v.readSections || [],
        unreadSections: v.unreadSections || [],
        done: !!v.done,
        completedAt: v.completedAt,
      };
    }
    const cur = progRef.current;
    return {
      chapterId: cur.chapterId,
      blockIndex: cur.blockIndex,
      furthestIndex: cur.furthestIndex,
      activeBlockId: cur.activeBlockId,
      percent: cur.percent,
      secondsRead: cur.secondsRead,
      bookmarks: cur.bookmarks,
      readSections: cur.readSections || [],
      unreadSections: cur.unreadSections || [],
      done: !!cur.done,
      completedAt: cur.completedAt,
      byChapter: by,
      updatedAt: Date.now(),
    } as ProgressState & { byChapter: Record<string, any> };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2100);
  }, []);

  // --- load book + saved progress -----------------------------------------
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [b, p, qz, qp] = await Promise.all([
          fetchBook(bookId),
          fetchProgress(bookId),
          builtin ? fetchQuizzes() : {},
          builtin ? fetchQuizProgress() : {},
        ]);
        if (!alive) return;
        if (!b || !b.chapters || !b.chapters.length) throw new Error('This book has no readable chapters.');
        setQuizzes(qz || {});
        const cleanQp: QuizProgress = {};
        for (const [k, v] of Object.entries(qp || {})) {
          if (v && typeof v === 'object' && typeof (v as any).bestScore === 'number') {
            cleanQp[k] = v as QuizRecord;
          }
        }
        quizProgressRef.current = cleanQp;
        setQuizProgress(cleanQp);
        const lib: Record<string, ProgRef> = {};
        if (p) {
          const pb = (p as any).byChapter;
          if (pb && typeof pb === 'object') {
            for (const [k, v] of Object.entries(pb)) lib[k] = coerceRec(k, v);
          }
          if (p.chapterId) lib[p.chapterId] = coerceRec(p.chapterId, p);
        }
        libraryRef.current = lib;
        const requested = new URLSearchParams(window.location.search).get('chapter');
        const initId = [requested, p?.chapterId, b.startChapterId].find((id) => b.chapters.some((c) => c.id === id));
        setActiveChapterId(initId || b.chapters[0].id);
        setBook(b);
      } catch (e: any) {
        if (alive) setLoadError(e?.message || String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [bookId, builtin]);

  // --- reset state when the chapter changes -------------------------------
  useLayoutEffect(() => {
    if (!chapter) return;
    restoredRef.current = false;
    setReady(false);
    const saved = libraryRef.current[chapter.id] || null;
    const lastIdx = Math.max(0, blocks.length - 1);
    const cur = saved ? clamp(saved.blockIndex, 0, lastIdx) : 0;
    const furthest = saved ? clamp(saved.furthestIndex, 0, lastIdx) : 0;
    const rec: ProgRef = {
      chapterId: chapter.id,
      blockIndex: cur,
      furthestIndex: furthest,
      activeBlockId: blocks[cur]?.id || null,
      percent: saved?.percent || 0,
      secondsRead: saved?.secondsRead || 0,
      bookmarks: saved?.bookmarks || [],
      readSections: saved?.readSections || [],
      unreadSections: saved?.unreadSections || [],
      done: !!saved?.done,
      completedAt: saved?.completedAt,
    };
    libraryRef.current[chapter.id] = rec;
    progRef.current = rec;
    setIsDone(!!rec.done);
    setBookmarks(rec.bookmarks);
    setReadSections(rec.readSections);
    setUnreadSections(rec.unreadSections);
    setProgressPct(rec.percent);
    setActiveBlockId(rec.activeBlockId);
    let sec: string | null = sections.length ? sections[0].blockId : null;
    for (const s of sections) if (s.blockIndex <= cur) sec = s.blockId;
    setActiveSecId(sec);
    dirtyRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter?.id]);

  // --- scroll tracking ------------------------------------------------------
  const updateActiveFromScroll = useCallback(() => {
    const art = articleRef.current;
    if (!art) return;
    const els = Array.from(art.querySelectorAll<HTMLElement>('.prose > [data-bid]'));
    if (!els.length) return;
    const line = 150;
    let idx = 0;
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (r.top <= line) idx = i;
      else break;
    }
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 6;
    if (atBottom && window.scrollY > 40) idx = els.length - 1;
    const { cum, total } = metaRef.current;
    if (!cum.length) return;
    const pr = progRef.current;
    const furthest = Math.max(pr.furthestIndex, idx);
    // progress counts fully-read blocks: 0% at the very top, 100% at the page bottom
    const blocksRead = atBottom ? els.length : furthest;
    const pct = Math.min(100, Math.round(((blocksRead > 0 ? cum[blocksRead - 1] : 0) / total) * 100));
    const bid = els[idx].dataset.bid || null;
    if (pr.blockIndex !== idx || pr.furthestIndex !== furthest) {
      pr.blockIndex = idx;
      pr.furthestIndex = furthest;
      dirtyRef.current = true;
      setProgressPct(pct);
      setActiveBlockId(bid);
    }
    pr.percent = pct;
    pr.activeBlockId = bid;
    pr.updatedAt = Date.now();
    const secs = sectionsRef.current;
    let sec: string | null = secs.length ? secs[0].blockId : null;
    for (const s of secs) {
      if (s.blockIndex <= idx) sec = s.blockId;
      else break;
    }
    setActiveSecId((prev) => (prev === sec ? prev : sec));
  }, []);

  // --- after DOM render: meta, search index, restore scroll ----------------
  useLayoutEffect(() => {
    if (!chapter) return;
    const art = articleRef.current;
    if (!art) return;
    const els = Array.from(art.querySelectorAll<HTMLElement>('.prose > [data-bid]'));
    const cum: number[] = [];
    let acc = 0;
    els.forEach((el) => {
      acc += countWords(el.textContent || '');
      cum.push(acc);
    });
    const total = Math.max(1, acc);
    metaRef.current = { cum, total };
    setWords(acc);

    // search index + heading labels
    const sitems: SearchItem[] = [];
    let lastHead = chapter.title;
    els.forEach((el, idx) => {
      const h = el.querySelector('[data-heading]');
      if (h) lastHead = (h.textContent || '').replace(/\s+/g, ' ').trim();
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text) sitems.push({ blockId: el.dataset.bid || '', blockIndex: idx, text, heading: lastHead });
    });
    setSearchItems(sitems);

    const pr = progRef.current;
    const readBlocks = clamp(pr.furthestIndex, 0, cum.length);
    pr.percent = Math.min(100, Math.round(((readBlocks > 0 ? cum[readBlocks - 1] : 0) / total) * 100));
    setProgressPct(pr.percent);

    if (!restoredRef.current && els.length) {
      restoredRef.current = true;
      const saved = libraryRef.current[chapter.id] || null;
      const same = !!saved && saved.chapterId === chapter.id;
      const targetIdx = same ? clamp(saved!.blockIndex ?? 0, 0, els.length - 1) : 0;
      const finish = () => {
        setReady(true);
        requestAnimationFrame(() => updateActiveFromScroll());
      };
      if (same && targetIdx > 0) {
        window.setTimeout(() => {
          scrollToEl(els[targetIdx], 'auto', 96);
          finish();
        }, 90);
      } else {
        window.scrollTo({ top: 0 });
        finish();
      }
    }
    const fontsAny = (document as any).fonts;
    if (fontsAny?.ready?.then) {
      fontsAny.ready.then(() => {
        if (restoredRef.current) updateActiveFromScroll();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter]);

  // --- scroll listener ------------------------------------------------------
  useEffect(() => {
    if (!chapter) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        updateActiveFromScroll();
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [chapter, updateActiveFromScroll]);

  // --- reading time counter -------------------------------------------------
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && progRef.current.chapterId) {
        progRef.current.secondsRead += 1;
        dirtyRef.current = true;
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // --- persist progress periodically + on hide/unload -----------------------
  useEffect(() => {
    const persist = () => {
      if (!progRef.current.chapterId) return;
      dirtyRef.current = false;
      saveProgress(bookId, snapshot());
    };
    const id = window.setInterval(() => {
      if (dirtyRef.current) persist();
    }, 2000);
    const onHide = () => {
      if (document.visibilityState === 'hidden' && progRef.current.chapterId) {
        beaconProgress(bookId, snapshot());
      }
    };
    const onUnload = () => {
      if (progRef.current.chapterId) beaconProgress(bookId, snapshot());
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [bookId, snapshot]);

  // --- scroll to the quiz after switching chapters from the dashboard --------
  useEffect(() => {
    if (!pendingQuizScroll || pendingQuizScroll !== chapter?.id || !ready) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById('chapter-quiz');
      if (el) scrollToEl(el, 'smooth', 92);
      setPendingQuizScroll(null);
    }, 140);
    return () => window.clearTimeout(t);
  }, [pendingQuizScroll, chapter?.id, ready]);

  // --- quiz attempts: merge into local progress + persist ---------------------
  const handleQuizFinish = useCallback(
    (chapterId: string, attempt: QuizAttempt) => {
      const prev = quizProgressRef.current;
      const rec = nextRecord(prev[chapterId], chapterId, attempt);
      const all: QuizProgress = { ...prev, [chapterId]: rec };
      quizProgressRef.current = all;
      setQuizProgress(all);
      saveQuizProgress(all);
      const badge = quizzes[chapterId]?.badge || 'Chapter badge';
      if (attempt.badgeEarned) {
        showToast(`Badge earned: ${badge} · +${attempt.xp} XP`);
      } else {
        showToast(`Quiz complete: ${attempt.score}/${attempt.total} · +${attempt.xp} XP`);
      }
    },
    [quizzes, showToast],
  );

  // --- settings persistence + TTS follow sync --------------------------------
  useEffect(() => {
    try {
      localStorage.setItem('evals-reader-settings', JSON.stringify(settings));
    } catch {
      /* ignore */
    }
    tts.setFollow(settings.followTts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  // --- actions ---------------------------------------------------------------
  const navigateTo = useCallback((blockId: string) => {
    const el = document.getElementById(`block-${blockId}`);
    if (!el) return;
    scrollToEl(el, 'smooth', 92);
    el.classList.add('flash');
    window.setTimeout(() => el.classList.remove('flash'), 1700);
  }, []);

  const switchChapter = useCallback(
    (id: string) => {
      if (!book || !book.chapters.some((c) => c.id === id)) return;
      if (chapter && id === chapter.id) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      // flush the current chapter's progress before leaving
      if (progRef.current.chapterId) {
        dirtyRef.current = false;
        saveProgress(bookId, snapshot());
      }
      tts.stop();
      setSettingsOpen(false);
      setActiveChapterId(id);
      window.history.replaceState(null, '', readerUrl(bookId, id));
      window.scrollTo({ top: 0 });
    },
    [bookId, book, chapter, snapshot, tts],
  );

  const openQuizFromDashboard = useCallback(
    (chapterId: string) => {
      setDashboardOpen(false);
      if (chapter && chapterId === chapter.id) {
        const el = document.getElementById('chapter-quiz');
        if (el) scrollToEl(el, 'smooth', 92);
        return;
      }
      setPendingQuizScroll(chapterId);
      switchChapter(chapterId);
    },
    [chapter, switchChapter],
  );

  const toggleChapterRead = useCallback((chapterId: string, _currentlyRead?: boolean) => {
    if (!book) return;
    const target = book.chapters.find((entry) => entry.id === chapterId);
    if (!target) return;
    const existing = libraryRef.current[chapterId];
    const rec: ProgRef = existing || coerceRec(chapterId, { chapterId });
    const next = !rec.done;
    rec.done = next;
    rec.completedAt = next ? Date.now() : undefined;
    if (next) rec.percent = 100;
    else if (chapterId === chapter?.id) {
      const { cum, total } = metaRef.current;
      const readBlocks = clamp(rec.furthestIndex, 0, cum.length);
      rec.percent = Math.min(100, Math.round(((readBlocks > 0 ? cum[readBlocks - 1] : 0) / total) * 100));
    } else {
      const blockCount = target.blocks?.length || 0;
      rec.percent = blockCount ? Math.min(99, Math.round((rec.furthestIndex / blockCount) * 100)) : 0;
    }
    libraryRef.current[chapterId] = rec;
    if (chapterId === chapter?.id) {
      progRef.current = rec;
      setIsDone(next);
      setProgressPct(rec.percent);
    }
    dirtyRef.current = false;
    saveProgress(bookId, snapshot());
    showToast(next ? `Marked “${target.title}” as read` : `Marked “${target.title}” as unread`);
  }, [book, chapter?.id, bookId, snapshot, showToast]);

  const toggleSectionRead = useCallback((blockId: string, currentlyRead: boolean) => {
    const pr = progRef.current;
    if (!pr.chapterId) return;
    const read = new Set(pr.readSections || []);
    const unread = new Set(pr.unreadSections || []);
    if (currentlyRead) {
      read.delete(blockId);
      unread.add(blockId);
    } else {
      unread.delete(blockId);
      read.add(blockId);
    }
    pr.readSections = [...read];
    pr.unreadSections = [...unread];
    setReadSections(pr.readSections);
    setUnreadSections(pr.unreadSections);
    dirtyRef.current = false;
    saveProgress(bookId, snapshot());
    showToast(currentlyRead ? 'Topic marked as unread' : 'Topic marked as read');
  }, [bookId, snapshot, showToast]);

  const toggleBookmark = useCallback(() => {
    const pr = progRef.current;
    const bid = pr.activeBlockId;
    if (!bid) return;
    const exists = pr.bookmarks.some((b) => b.blockId === bid);
    let next: BookmarkType[];
    if (exists) {
      next = pr.bookmarks.filter((b) => b.blockId !== bid);
    } else {
      const el = document.getElementById(`block-${bid}`);
      const snippet = ((el?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 92) || 'Bookmark') + '…';
      next = [{ blockId: bid, index: pr.blockIndex, snippet, createdAt: Date.now() }, ...pr.bookmarks];
    }
    pr.bookmarks = next;
    setBookmarks(next);
    dirtyRef.current = true;
    showToast(exists ? 'Bookmark removed' : 'Bookmark added');
  }, [showToast]);

  const removeBookmark = useCallback((blockId: string) => {
    const pr = progRef.current;
    pr.bookmarks = pr.bookmarks.filter((b) => b.blockId !== blockId);
    setBookmarks(pr.bookmarks);
    dirtyRef.current = true;
  }, []);

  const startListening = useCallback(() => {
    const el = progRef.current.activeBlockId ? document.getElementById(`block-${progRef.current.activeBlockId}`) : null;
    tts.startFromElement(el);
  }, [tts]);

  // After read-aloud finishes a chapter, switch to the next one automatically.
  useEffect(() => {
    if (!pendingContinue) return;
    const target = pendingContinue;
    setPendingContinue(null);
    switchChapter(target);
  }, [pendingContinue, switchChapter]);

  // Once the next chapter is rendered, continue narration from its beginning.
  useEffect(() => {
    if (!ready || !chapter || autoStartChapterRef.current !== chapter.id) return;
    autoStartChapterRef.current = null;
    showToast(`Continuing narration: ${chapter.title}`);
    const first = articleRef.current?.querySelector<HTMLElement>('.prose > [data-bid]') || null;
    tts.startFromElement(first);
  }, [ready, chapter, tts, showToast]);

  // --- keyboard shortcuts ------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      if (k === 'escape') {
        if (shortcutsOpen) setShortcutsOpen(false);
        else if (videoOpen) setVideoOpen(false);
        else if (lightbox) setLightbox(null);
        else if (settingsOpen) setSettingsOpen(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], dialog, .quiz-section')) return;
      if (searchOpen || settingsOpen || dashboardOpen || lightbox || videoOpen) return;

      // ? opens the keyboard shortcut guide.
      if (k === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (shortcutsOpen) return;

      // Space passes to the next sentence while read-aloud is active; Shift+Space goes back.
      if (e.code === 'Space') {
        if (tts.status === 'idle') return;
        e.preventDefault();
        if (e.shiftKey) tts.prev();
        else tts.next();
        return;
      }
      // P starts read-aloud or toggles play/pause.
      if (k === 'p') {
        e.preventDefault();
        if (tts.status === 'idle') startListening();
        else tts.toggle();
        return;
      }
      // J scrolls to the paragraph currently being spoken.
      if (k === 'j' && tts.status !== 'idle') {
        e.preventDefault();
        tts.jumpToCurrent();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, settingsOpen, videoOpen, searchOpen, dashboardOpen, shortcutsOpen, tts, startListening]);

  /** Click on any word → start narration from the sentence that contains it. */
  const handleProseClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('a, button, pre, table, .codeblock, .example-tag, .tts-skip, .figure-card, .equation, .callout-title')) {
        return;
      }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return; // the user dragged to select text — don't hijack it
      let node: Node | null = null;
      let off = 0;
      const docAny = document as any;
      if (typeof docAny.caretPositionFromPoint === 'function') {
        const pos = docAny.caretPositionFromPoint(e.clientX, e.clientY);
        if (pos) {
          node = pos.offsetNode;
          off = pos.offset;
        }
      } else if (typeof docAny.caretRangeFromPoint === 'function') {
        const r = docAny.caretRangeFromPoint(e.clientX, e.clientY);
        if (r) {
          node = r.startContainer;
          off = r.startOffset;
        }
      }
      if (!node) return;
      const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
      if (!el) return;
      const readable = el.closest<HTMLElement>('p, h2, h3, h4, li, dt, figcaption');
      if (!readable) return;
      const art = articleRef.current;
      if (!art || !art.contains(readable)) return;
      if (readable.closest('pre, table, .codeblock, .example-tag, .tts-skip, .callout-title')) return;
      if ((readable.textContent || '').trim().length < 2) return;
      const blockEl = readable.closest<HTMLElement>('.prose > [data-bid]');
      if (!blockEl) return;
      const bid = blockEl.dataset.bid || '';
      if (!bid) return;
      const offsetReadable = textOffsetIn(readable, node, off);
      const offsetBlock = textOffsetIn(blockEl, node, off);
      tts.startAtSelection({
        blockId: bid,
        blockEl,
        readableEl: readable,
        offsetBlock,
        offsetReadable,
      });
    },
    [tts],
  );

  const patchSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    if (patch.theme) appearance.choose(patch.theme);
  }, [appearance.choose]);

  const onSearchPick = useCallback(
    (item: SearchItem) => {
      navigateTo(item.blockId);
    },
    [navigateTo],
  );

  const isBookmarked = !!activeBlockId && bookmarks.some((b) => b.blockId === activeBlockId);

  const nextChapter = chapter ? chapters[chapters.indexOf(chapter) + 1] : undefined;

  const displayPct = isDone ? 100 : progressPct;
  const chapterPercents: Record<string, number> = {};
  const chapterDone: Record<string, boolean> = {};
  for (const c of chapters) {
    const rec = libraryRef.current[c.id];
    const curDone = c.id === chapter?.id ? isDone : !!rec?.done;
    chapterDone[c.id] = curDone;
    chapterPercents[c.id] = curDone ? 100 : c.id === chapter?.id ? progressPct : rec?.percent || 0;
  }

  // ---- whole-book progress (weighted by pages, across every chapter) ----
  const chapterSpans = chapters.map((c) => {
    const start = c.start_page;
    const end = c.end_page;
    return typeof start === 'number' && typeof end === 'number' && end >= start
      ? Math.max(1, end - start + 1)
      : 0;
  });
  const hasPageSpans = chapterSpans.some((span) => span > 0);
  const spanTotal = chapterSpans.reduce((sum, span) => sum + span, 0);
  let readWords = 0;
  let weightedRead = 0;
  let weightTotal = 0;
  let chaptersDoneCount = 0;
  let secondsReadTotal = 0;
  let bookmarkTotal = 0;
  for (let i = 0; i < chapters.length; i++) {
    const c = chapters[i];
    const w = bookWeights.byChapter[c.id] || { words: 1, cum: [1] };
    const rec = libraryRef.current[c.id];
    const curDone = c.id === chapter?.id ? isDone : !!rec?.done;
    const frac = curDone ? 1 : c.id === chapter?.id
      ? clamp(progressPct / 100, 0, 1)
      : clamp((rec?.percent || 0) / 100, 0, 1);
    const weight = hasPageSpans ? chapterSpans[i] : w.words;
    if (weight > 0) {
      weightedRead += frac * weight;
      weightTotal += weight;
    }
    let fracForWords = 0;
    if (curDone) fracForWords = 1;
    else if (rec) {
      const blocksRead = clamp(rec.furthestIndex, 0, w.cum.length);
      const rw = blocksRead > 0 ? w.cum[blocksRead - 1] : 0;
      fracForWords = Math.min(1, rw / w.words);
      if (fracForWords === 0 && rec.percent > 0) fracForWords = Math.min(1, rec.percent / 100);
    } else if (c.id === chapter?.id) {
      fracForWords = clamp(progressPct / 100, 0, 1);
    }
    readWords += fracForWords * w.words;
    if (curDone) chaptersDoneCount += 1;
    if (rec) {
      secondsReadTotal += rec.secondsRead || 0;
      bookmarkTotal += Array.isArray(rec.bookmarks) ? rec.bookmarks.length : 0;
    }
  }
  const totalBookWords = bookWeights.totalWords;
  const bookFraction = weightTotal > 0 ? Math.min(1, Math.max(0, weightedRead / weightTotal)) : 0;
  const pagesTotal = book?.pageCount && book.pageCount > 0 ? book.pageCount : spanTotal;
  const pagesRead = pagesTotal > 0 ? Math.min(pagesTotal, Math.round(bookFraction * pagesTotal)) : 0;
  const pagesLeft = Math.max(0, pagesTotal - pagesRead);
  const bookPercent = Math.min(100, Math.round(bookFraction * 100));
  const wordsLeft = Math.max(0, Math.round(totalBookWords - readWords));
  const minutesLeft = wordsLeft > 0 ? Math.max(1, Math.round(wordsLeft / 230)) : 0;
  const bookStats: ReadingStats = {
    percent: bookPercent,
    pagesRead,
    pagesTotal,
    pagesLeft,
    chaptersDone: chaptersDoneCount,
    chaptersTotal: chapters.length,
    secondsRead: Math.round(secondsReadTotal),
    bookmarks: bookmarkTotal,
    finished: chapters.length > 0 && chaptersDoneCount === chapters.length,
    minutesLeft,
    wordsLeft,
    audioPercent,
  };
  const chapterSpan = chapter && typeof chapter.start_page === 'number' && typeof chapter.end_page === 'number'
    ? Math.max(1, chapter.end_page - chapter.start_page + 1)
    : 0;
  const chapterPagesLeft = chapterSpan > 0
    ? Math.max(0, Math.round(chapterSpan * (1 - clamp(displayPct / 100, 0, 1))))
    : null;

  const appStyle = {
    '--fs': `${settings.fontSize}px`,
    '--lh': settings.lineHeight,
    '--read-w': `${settings.width}px`,
  } as React.CSSProperties;

  // ---------------------------------------------------------------------------
  return (
    <div className="app reader-app" data-theme={appearance.theme} data-font={settings.font} style={appStyle}>
      <TopBar
        percent={displayPct}
        bookTitle={book?.title || 'Reader'}
        chapterLabel={chapter?.title || 'Reader'}
        sidebarOpen={sidebarOpen}
        onMenu={() => setSidebarOpen((v) => !v)}
        onSearch={() => setSearchOpen(true)}
        onSettings={() => setSettingsOpen((v) => !v)}
        onShortcuts={() => setShortcutsOpen((v) => !v)}
        settingsOpen={settingsOpen}
        shortcutsOpen={shortcutsOpen}
      />

      {book && chapter && (
        <Sidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          book={book}
          chapter={chapter}
          sections={sections}
          activeSecId={activeSecId}
          percent={displayPct}
          furthestIndex={isDone ? blocks.length : progRef.current.furthestIndex}
          bookmarks={bookmarks}
          chapterPercents={chapterPercents}
          chapterDone={chapterDone}
          readSections={readSections}
          unreadSections={unreadSections}
          stats={bookStats}
          quizProgress={quizProgress}
          hasQuiz={!!quizzes[chapter.id]}
          hasQuizzes={hasQuizzes}
          onOpenDashboard={() => setDashboardOpen(true)}
          onNavigate={navigateTo}
          onRemoveBookmark={removeBookmark}
          onSelectChapter={switchChapter}
          onToggleChapterRead={toggleChapterRead}
          onToggleSectionRead={toggleSectionRead}
        />
      )}

      <main className={`main ${chapter && sidebarOpen ? 'with-side' : ''}`}>
        {!book && !loadError && (
          <div className="splash">
            <div className="splash-book">
              <BookOpen size={26} />
            </div>
            <div className="splash-title">Opening your library…</div>
            <div className="splash-sub">
              <LoaderCircle size={14} className="spin" /> loading your chapters
            </div>
          </div>
        )}

        {loadError && (
          <div className="splash">
            <div className="splash-title">Could not load the book</div>
            <div className="splash-sub">{loadError}</div>
            <button className="btn-primary" onClick={() => window.location.reload()}>
              Try again
            </button>
          </div>
        )}

        {book && chapter && (
          <article className={`chapter ${ready ? 'ready' : ''}`} ref={articleRef} key={chapter.id}>
            <header className="chapter-head">
              {chapter.number && <p className="reader-chapter-label">Chapter {chapter.number}</p>}
              <h1 className="ch-title">{chapter.title}</h1>
              <div className="reader-chapter-meta">
                {chapter.start_page && <span>Pages {chapter.start_label || chapter.start_page}{chapter.end_page !== chapter.start_page ? `–${chapter.end_label || chapter.end_page}` : ''}</span>}
                {hasText && <span>{fmtMinutes(words)}</span>}
                {chapterPagesLeft !== null && <span>Chapter {displayPct}% · {chapterPagesLeft} {chapterPagesLeft === 1 ? 'page' : 'pages'} left</span>}
                {bookStats.pagesTotal > 0 && <span>Book {bookStats.percent}% · {bookStats.pagesLeft} {bookStats.pagesLeft === 1 ? 'page' : 'pages'} left · {bookStats.minutesLeft > 0 ? `~${fmtDuration(bookStats.minutesLeft * 60)} left` : 'Finished'}</span>}
              </div>
              <div className="reader-actions">
                {hasText && <button className="btn-primary" onClick={startListening}><Headphones size={16} /> Read aloud</button>}
                <button className={`btn-ghost ${isBookmarked ? 'on' : ''}`} onClick={toggleBookmark}>
                  {isBookmarked ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
                  {isBookmarked ? 'Bookmarked' : 'Bookmark'}
                </button>
                {book.viewUrl ? (
                  <a className="btn-ghost" href={chapter.start_page ? `${book.viewUrl}#page=${chapter.start_page}` : book.viewUrl} target="_blank" rel="noreferrer"><FileText size={15} /> Original PDF</a>
                ) : book.sourceUrl && (
                  <a className="btn-ghost" href={book.sourceUrl} download><FileText size={15} /> Download {book.format}</a>
                )}
              </div>
            </header>

            {book.hasExplainer && String(chapter.number) === '1' && <VideoExplainerCard onPlay={() => setVideoOpen(true)} />}

            <div className="prose" onClick={handleProseClick}>
              {blocks.map((b) => (
                <div className={`blk blk-${b.t}`} data-bid={b.id} id={`block-${b.id}`} key={b.id}>
                  <BlockView block={b} onZoom={setLightbox} />
                </div>
              ))}
            </div>

            <footer className="reader-chapter-end">
              <div>
                {nextChapter ? <><span>Up next</span><strong>{nextChapter.title}</strong></> : <strong>End of book</strong>}
              </div>
              <button className={`btn-ghost small ${isDone ? 'done-on' : ''}`} onClick={() => toggleChapterRead(chapter.id)}>
                <CheckCircle2 size={15} /> {isDone ? 'Marked as read' : 'Mark chapter as read'}
              </button>
              {nextChapter && <button className="btn-primary small" onClick={() => switchChapter(nextChapter.id)}>
                Next <ArrowRight size={15} />
              </button>}
            </footer>

            <QuizSection
              chapter={chapter}
              quiz={quizzes[chapter.id]}
              record={quizProgress[chapter.id]}
              onFinish={handleQuizFinish}
            />
          </article>
        )}
      </main>

      {settingsOpen && (
        <>
          <div className="settings-scrim" onClick={() => setSettingsOpen(false)} />
          <SettingsPanel settings={{ ...settings, theme: appearance.theme }} onChange={patchSettings} onClose={() => setSettingsOpen(false)} />
        </>
      )}

      <SearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        items={searchItems}
        onPick={onSearchPick}
        placeholder="Find in chapter…"
      />

      <ShortcutHelp open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {lightbox && (
        <div className="lightbox" onMouseDown={() => setLightbox(null)}>
          <div className="lightbox-inner" onMouseDown={(e) => e.stopPropagation()}>
            <button className="lightbox-close" onClick={() => setLightbox(null)} aria-label="Close figure">
              <X size={18} />
            </button>
            <img src={lightbox.src} alt={lightbox.caption} />
            {lightbox.caption && <div className="lightbox-cap">{lightbox.caption}</div>}
          </div>
        </div>
      )}

      <TtsPlayer tts={tts} />

      <VideoModal open={videoOpen} onClose={() => setVideoOpen(false)} />

      <QuizDashboard
        open={dashboardOpen}
        onClose={() => setDashboardOpen(false)}
        chapters={chapters}
        quizzes={quizzes}
        progress={quizProgress}
        onOpenQuiz={openQuizFromDashboard}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
