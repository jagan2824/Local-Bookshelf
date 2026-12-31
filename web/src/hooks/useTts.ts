import { useCallback, useEffect, useRef, useState } from 'react';
import { BUILTIN_BOOK, fetchTtsAudio, fetchTtsStatus } from '../api';
import {
  buildTtsUnits,
  buildTtsUnitsWithManifest,
  rangeFromOffsets,
  type TtsUnit,
} from '../lib/text';
import type { AudioManifest, TtsStatusInfo } from '../types';

export type TtsPlayState = 'idle' | 'preparing' | 'playing' | 'paused';

const VOICE_LANG: Record<string, string> = {
  ryan: 'English',
  aiden: 'English',
  serena: 'Chinese',
  vivian: 'Chinese',
  uncle_fu: 'Chinese',
  dylan: 'Chinese',
  eric: 'Chinese',
  ono_anna: 'Japanese',
  sohee: 'Korean',
};

export interface SelectionStart {
  blockId: string;
  blockEl: HTMLElement;
  readableEl: HTMLElement;
  offsetBlock: number;
  offsetReadable: number;
}

export interface TtsController {
  status: TtsPlayState;
  units: TtsUnit[];
  index: number;
  voice: string;
  speed: number;
  follow: boolean;
  error: string | null;
  info: TtsStatusInfo | null;
  startFromElement: (el?: HTMLElement | null) => void;
  startAtSelection: (sel: SelectionStart) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  stop: () => void;
  jumpToCurrent: () => void;
  setVoice: (v: string) => void;
  setSpeed: (s: number) => void;
  setFollow: (f: boolean) => void;
}

export function useTts(
  getArticle: () => HTMLElement | null,
  getChapterId: () => string | null,
  initialFollow = true,
  bookId = BUILTIN_BOOK,
  onChapterEnd?: () => void,
): TtsController {
  const onChapterEndRef = useRef(onChapterEnd);
  onChapterEndRef.current = onChapterEnd;
  const [status, setStatus] = useState<TtsPlayState>('idle');
  const [units, setUnits] = useState<TtsUnit[]>([]);
  const [index, setIndex] = useState(0);
  const [voice, setVoiceState] = useState('ryan');
  const [speed, setSpeedState] = useState(1);
  const [follow, setFollowState] = useState(initialFollow);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<TtsStatusInfo | null>(null);

  const statusRef = useRef<TtsPlayState>('idle');
  const unitsRef = useRef<TtsUnit[]>([]);
  const indexRef = useRef(0);
  const voiceRef = useRef('ryan');
  const speedRef = useRef(1);
  const followRef = useRef(initialFollow);
  const tokenRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cacheRef = useRef<Map<string, string>>(new Map()); // key → object URL (live synthesis)
  const pendingRef = useRef<Map<string, Promise<string>>>(new Map());
  const manifestRef = useRef<AudioManifest | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const endedRef = useRef<() => void>(() => {});
  const playAtRef = useRef<(i: number) => void>(() => {});
  const browserSpeech = useRef<SpeechSynthesisUtterance | null>(null);
  const infoRef = useRef<TtsStatusInfo | null>(null);

  const cancelBrowserSpeech = useCallback(() => {
    if (!browserSpeech.current) return;
    browserSpeech.current = null;
    window.speechSynthesis.cancel();
  }, []);

  const updateStatus = useCallback((s: TtsPlayState) => {
    statusRef.current = s;
    setStatus(s);
  }, []);

  // create the audio element once
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audioRef.current = audio;
    const onEnded = () => endedRef.current();
    audio.addEventListener('ended', onEnded);
    return () => {
      audio.removeEventListener('ended', onEnded);
      audio.pause();
      audio.src = '';
    };
  }, []);

  // poll TTS backend status (live fallback model)
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      const s = await fetchTtsStatus();
      if (!alive) return;
      if (s) {
        infoRef.current = s;
        setInfo(s);
      }
      if (s?.live_tts && (s.state === 'loading' || s.state === 'idle')) {
        timer = window.setTimeout(tick, 2500);
      }
    };
    tick();
    return () => {
      alive = false;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  const clearHighlight = useCallback(() => {
    try {
      const h = (CSS as any).highlights;
      if (h) h.delete('tts');
    } catch {
      /* noop */
    }
    if (activeElRef.current) {
      activeElRef.current.classList.remove('tts-active');
      activeElRef.current = null;
    }
  }, []);

  const highlightUnit = useCallback(
    (unit: TtsUnit) => {
      clearHighlight();
      let range: Range | null = null;
      try {
        range = rangeFromOffsets(unit.el, unit.start, unit.end);
        const h = (CSS as any).highlights;
        if (range && unit.end > unit.start && h && typeof (window as any).Highlight === 'function') {
          const hl = new (window as any).Highlight(range);
          h.set('tts', hl);
        }
      } catch {
        /* fallback below */
      }
      unit.el.classList.add('tts-active');
      activeElRef.current = unit.el;
      if (followRef.current) {
        try {
          // Follow the exact sentence/segment rect, not just the whole block; keep it above the floating player.
          const rects = range
            ? Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0)
            : [];
          let top: number;
          let bottom: number;
          if (rects.length) {
            top = Math.min(...rects.map((rect) => rect.top));
            bottom = Math.max(...rects.map((rect) => rect.bottom));
          } else {
            const rect = unit.el.getBoundingClientRect();
            top = rect.top;
            bottom = rect.bottom;
          }
          const topLimit = 82;
          const bottomLimit = window.innerHeight - 196;
          if (top < topLimit || bottom > bottomLimit) {
            const target = window.scrollY + top - Math.max(110, window.innerHeight * 0.34);
            window.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
          }
        } catch {
          /* noop */
        }
      }
    },
    [clearHighlight],
  );

  // keep the sentence highlight moving while a pre-generated block audio plays
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => {
      if (statusRef.current !== 'playing') return;
      const us = unitsRef.current;
      const i = indexRef.current;
      const cur = us[i];
      if (!cur || cur.kind !== 'manifest' || !cur.file) return;
      const t = audio.currentTime;
      let j = i;
      while (j + 1 < us.length) {
        const n = us[j + 1];
        if (n.kind === 'manifest' && n.file === cur.file && t >= (n.segStart || 0) - 0.02) j++;
        else break;
      }
      if (j !== i) {
        indexRef.current = j;
        setIndex(j);
        highlightUnit(us[j]);
      }
    };
    audio.addEventListener('timeupdate', onTime);
    return () => audio.removeEventListener('timeupdate', onTime);
  }, [highlightUnit]);

  const getAudioUrl = useCallback(async (text: string): Promise<string> => {
    const v = voiceRef.current;
    const key = `${v}|${text}`;
    const cached = cacheRef.current.get(key);
    if (cached) return cached;
    let p = pendingRef.current.get(key);
    if (!p) {
      p = fetchTtsAudio(text, v, VOICE_LANG[v] || 'English')
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          cacheRef.current.set(key, url);
          return url;
        })
        .finally(() => {
          pendingRef.current.delete(key);
        });
      pendingRef.current.set(key, p);
    }
    return p;
  }, []);

  const prefetch = useCallback(
    (i: number) => {
      const us = unitsRef.current;
      if (i < 0 || i >= us.length) return;
      const u = us[i];
      if (!u || u.kind !== 'live') return; // manifest audio is already on disk
      const key = `${voiceRef.current}|${u.text}`;
      if (cacheRef.current.has(key) || pendingRef.current.has(key)) return;
      getAudioUrl(u.text).catch(() => {
        /* ignore prefetch errors */
      });
    },
    [getAudioUrl],
  );

  const playAt = useCallback(
    async (i: number) => {
      const us = unitsRef.current;
      if (!us.length) return;
      i = Math.max(0, Math.min(us.length - 1, i));
      const token = ++tokenRef.current;
      indexRef.current = i;
      setIndex(i);
      setError(null);
      const unit = us[i];
      const audio = audioRef.current;
      if (!audio) return;
      cancelBrowserSpeech();

      // ---- pre-generated block audio on disk ---------------------------------
      if (unit.kind === 'manifest' && unit.file) {
        highlightUnit(unit);
        // A manifest unit never needs synthesis — start immediately.
        try {
          const curPath = audio.src ? new URL(audio.src, window.location.href).pathname : '';
          const target = '/audio/' + unit.file.replace(/^\/+/, '');
          const sameFile = curPath === target;
          if (!sameFile) {
            audio.src = target;
            audio.load();
          }
          audio.playbackRate = speedRef.current;
          const seek = Math.max(0, (unit.segStart || 0) + 0.002);
          const applySeek = () => {
            try {
              audio.currentTime = seek;
            } catch {
              /* noop */
            }
          };
          if (audio.readyState >= 1) applySeek();
          else audio.addEventListener('loadedmetadata', applySeek, { once: true });
          await audio.play();
          if (token !== tokenRef.current) {
            return;
          }
          updateStatus('playing');
        } catch (e: any) {
          if (token !== tokenRef.current) return;
          updateStatus('paused');
          setError(e?.message ? String(e.message) : 'Audio playback failed');
        }
        return;
      }

      // ---- live synthesis fallback -------------------------------------------
      highlightUnit(unit);
      if (infoRef.current?.live_tts === false) {
        const synth = window.speechSynthesis;
        const voices = synth?.getVoices().filter((candidate) => candidate.localService) || [];
        const localVoice = voices.find((candidate) => candidate.default) || voices[0];
        if (!localVoice) {
          updateStatus('paused');
          setError('Install an on-device voice or configure local Qwen3-TTS to listen.');
          return;
        }
        audio.pause();
        const utterance = new SpeechSynthesisUtterance(unit.text);
        utterance.voice = localVoice;
        utterance.lang = localVoice.lang;
        utterance.rate = speedRef.current;
        browserSpeech.current = utterance;
        utterance.onend = () => {
          if (browserSpeech.current !== utterance) return;
          browserSpeech.current = null;
          endedRef.current();
        };
        utterance.onerror = () => {
          if (browserSpeech.current !== utterance) return;
          browserSpeech.current = null;
          updateStatus('paused');
          setError('The on-device voice could not play this sentence.');
        };
        synth.speak(utterance);
        updateStatus('playing');
        return;
      }
      updateStatus('preparing');
      try {
        const url = await getAudioUrl(unit.text);
        if (token !== tokenRef.current) return;
        audio.src = url;
        audio.playbackRate = speedRef.current;
        await audio.play();
        if (token !== tokenRef.current) {
          audio.pause();
          return;
        }
        updateStatus('playing');
        prefetch(i + 1);
        prefetch(i + 2);
      } catch (e: any) {
        if (token !== tokenRef.current) return;
        updateStatus('paused');
        setError(e?.message ? String(e.message) : 'Audio playback failed');
      }
    },
    [cancelBrowserSpeech, getAudioUrl, highlightUnit, prefetch, updateStatus],
  );
  playAtRef.current = playAt;

  const finish = useCallback(() => {
    clearHighlight();
    updateStatus('idle');
    onChapterEndRef.current?.();
  }, [clearHighlight, updateStatus]);

  endedRef.current = () => {
    const us = unitsRef.current;
    let i = indexRef.current;
    const cur = us[i];
    // Make sure we don't skip the tail sentences of a pre-generated block if the
    // last `timeupdate` event arrived before the audio ended.
    if (cur && cur.kind === 'manifest' && cur.file) {
      while (i + 1 < us.length && us[i + 1].kind === 'manifest' && us[i + 1].file === cur.file) i++;
      indexRef.current = i;
      setIndex(i);
    }
    if (i < us.length - 1) {
      playAtRef.current(i + 1);
    } else {
      finish();
    }
  };

  // Fetch this chapter's pre-generated manifest and build the ordered playback units.
  const loadUnits = useCallback(async (): Promise<TtsUnit[]> => {
    const article = getArticle();
    if (!article) return [];
    const cid = getChapterId();
    let manifest: AudioManifest | null = null;
    if (cid) {
      const chapter = encodeURIComponent(cid);
      const sources = [];
      if (voiceRef.current === 'ryan') sources.push(`/audio/narrated/${encodeURIComponent(bookId)}/${chapter}.json`);
      if (bookId === BUILTIN_BOOK) sources.push(`/audio/${chapter}.json`);
      for (const source of sources) {
        try {
          const response = await fetch(source, { cache: 'no-store' });
          if (!response.ok) continue;
          const saved = (await response.json()) as AudioManifest;
          if (Array.isArray(saved?.blocks) && saved.blocks.length
              && (saved.engine === 'Kokoro' || saved.voice === voiceRef.current)) {
            manifest = saved;
            break;
          }
        } catch {
          // Try the next source or live playback.
        }
      }
    }
    manifestRef.current = manifest;
    let us = buildTtsUnitsWithManifest(article, manifest);
    if (us.length && us.every((u) => u.kind !== 'manifest')) {
      // manifest didn't map to anything usable — rebuild pure DOM units
      us = buildTtsUnits(article);
      manifestRef.current = null;
    }
    if (us.length) {
      unitsRef.current = us;
      setUnits(us);
    }
    return us;
  }, [bookId, getArticle, getChapterId]);

  const startFromElement = useCallback(
    async (el?: HTMLElement | null) => {
      const us = await loadUnits();
      if (!us.length) {
        setError('Nothing to read on this page');
        return;
      }
      let startIdx = 0;
      if (el) {
        const elRect = el.getBoundingClientRect();
        let best = -1;
        let bestDiff = Infinity;
        for (const u of us) {
          if (u.el === el) {
            best = u.index;
            bestDiff = 0;
            break;
          }
          const r = u.el.getBoundingClientRect();
          const diff = Math.abs(r.top - elRect.top);
          if (diff < bestDiff && r.bottom > 60) {
            bestDiff = diff;
            best = u.index;
          }
        }
        if (best >= 0 && bestDiff < 240) startIdx = best;
        else {
          const firstVisible = us.findIndex((u) => u.el.getBoundingClientRect().bottom > 150);
          startIdx = firstVisible >= 0 ? firstVisible : 0;
        }
      }
      playAt(startIdx);
    },
    [loadUnits, playAt],
  );

  /** Start narration from the sentence that contains the clicked word. */
  const startAtSelection = useCallback(
    async (sel: SelectionStart) => {
      const us = await loadUnits();
      if (!us.length) {
        setError('Nothing to read on this page');
        return;
      }
      let target: TtsUnit | null = null;
      const manifestUnits = us.filter(
        (u) => u.kind === 'manifest' && u.blockId === sel.blockId && u.el === sel.blockEl,
      );
      if (manifestUnits.length) {
        // pre-generated block: segments carry raw offsets inside the top-level block element
        const off = sel.offsetBlock;
        target =
          manifestUnits.find((u) => off >= u.start && off < u.end) ||
          manifestUnits.find((u) => u.start >= off) ||
          manifestUnits[manifestUnits.length - 1];
      } else {
        const blockUnits = us.filter((u) => u.blockId === sel.blockId);
        if (blockUnits.length) {
          const sameEl = blockUnits.filter((u) => u.el === sel.readableEl);
          if (sameEl.length) {
            const off = sel.offsetReadable;
            target =
              sameEl.find((u) => off >= u.start && off < u.end) ||
              sameEl.find((u) => u.start >= off) ||
              sameEl[sameEl.length - 1];
          } else {
            target = blockUnits[0];
          }
        }
      }
      if (!target) target = us[0];
      playAt(target.index);
    },
    [loadUnits, playAt],
  );

  const toggle = useCallback(() => {
    const st = statusRef.current;
    const audio = audioRef.current;
    if (st === 'idle') {
      startFromElement();
      return;
    }
    if (st === 'playing') {
      if (browserSpeech.current) window.speechSynthesis.pause();
      audio?.pause();
      updateStatus('paused');
    } else if (st === 'paused') {
      if (browserSpeech.current) {
        window.speechSynthesis.resume();
        updateStatus('playing');
      } else if (audio?.src && (infoRef.current?.live_tts !== false || unitsRef.current[indexRef.current]?.kind === 'manifest')) {
        audio.playbackRate = speedRef.current;
        audio
          .play()
          .then(() => updateStatus('playing'))
          .catch((e) => setError(String(e?.message || e)));
      } else {
        playAt(indexRef.current);
      }
    }
    // if preparing — wait for live audio; user can press Stop to cancel
  }, [playAt, startFromElement, updateStatus]);

  const next = useCallback(() => {
    if (!unitsRef.current.length) return;
    if (indexRef.current < unitsRef.current.length - 1) playAt(indexRef.current + 1);
  }, [playAt]);

  const prev = useCallback(() => {
    if (!unitsRef.current.length) return;
    if (indexRef.current > 0) playAt(indexRef.current - 1);
    else playAt(0);
  }, [playAt]);

  const stop = useCallback(() => {
    tokenRef.current++;
    cancelBrowserSpeech();
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      try {
        audio.load();
      } catch {
        /* noop */
      }
    }
    clearHighlight();
    updateStatus('idle');
  }, [cancelBrowserSpeech, clearHighlight, updateStatus]);

  /** Scroll the page to the paragraph/sentence currently being read aloud. */
  const jumpToCurrent = useCallback(() => {
    const unit = unitsRef.current[indexRef.current];
    const el = unit?.el;
    if (!el) return;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('tts-jump-flash');
      void el.offsetWidth;
      el.classList.add('tts-jump-flash');
      window.setTimeout(() => el.classList.remove('tts-jump-flash'), 1200);
    } catch {
      /* noop */
    }
  }, []);

  const setVoice = useCallback(
    (v: string) => {
      const prevVoice = voiceRef.current;
      voiceRef.current = v;
      setVoiceState(v);
      if (statusRef.current === 'idle') return;
      const manifest = manifestRef.current;
      if (manifest && manifest.voice !== v) {
        // pre-generated audio is for another voice → switch to live synthesis units
        const article = getArticle();
        const curUnit = unitsRef.current[indexRef.current];
        const blockId = curUnit?.blockId || null;
        manifestRef.current = null;
        if (article) {
          const us = buildTtsUnits(article).map((u, idx) => ({ ...u, index: idx, kind: 'live' as const }));
          if (us.length) {
            unitsRef.current = us;
            setUnits(us);
            let target = us.findIndex((u) => u.blockId === blockId);
            if (target < 0) target = Math.min(indexRef.current, us.length - 1);
            indexRef.current = target;
            playAtRef.current(target);
          }
        }
        return;
      }
      if (prevVoice !== v) {
        // restart the current sentence with the new voice
        playAtRef.current(indexRef.current);
      }
    },
    [getArticle],
  );

  const setSpeed = useCallback((s: number) => {
    speedRef.current = s;
    setSpeedState(s);
    if (browserSpeech.current && statusRef.current === 'playing') {
      playAtRef.current(indexRef.current);
    }
    if (audioRef.current) {
      try {
        audioRef.current.playbackRate = s;
      } catch {
        /* noop */
      }
    }
  }, []);

  const setFollow = useCallback((f: boolean) => {
    followRef.current = f;
    setFollowState(f);
  }, []);

  // cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      tokenRef.current++;
      cancelBrowserSpeech();
      for (const url of cacheRef.current.values()) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* noop */
        }
      }
      cacheRef.current.clear();
      clearHighlight();
    };
  }, [cancelBrowserSpeech, clearHighlight]);

  return {
    status,
    units,
    index,
    voice,
    speed,
    follow,
    error,
    info,
    startFromElement,
    startAtSelection,
    toggle,
    next,
    prev,
    stop,
    jumpToCurrent,
    setVoice,
    setSpeed,
    setFollow,
  };
}
