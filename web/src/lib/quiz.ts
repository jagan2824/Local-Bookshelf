import type { Quiz, QuizProgress, QuizQuestion, QuizRecord } from '../types';

/** Score fraction (0–1) needed to earn a chapter badge. */
export const BADGE_THRESHOLD = 0.8;
/** XP awarded for a first-try correct answer; using the hint lowers it to HINT_XP. */
export const FULL_XP = 10;
export const HINT_XP = 6;

export const LEVEL_TITLES = [
  'Curious Reader',
  'Gulf Spotter',
  'Trace Tracer',
  'Eval Apprentice',
  'Judge Wrangler',
  'Metric Maven',
  'Agent Auditor',
  'Experiment Driver',
  'Flywheel Engineer',
  'Eval Master',
];

export const LEVEL_STEP = 100;

export interface LevelInfo {
  level: number;
  title: string;
  xp: number;
  /** XP earned inside the current level */
  into: number;
  /** XP needed to finish the current level */
  span: number;
  /** total XP at which the next level starts */
  nextAt: number;
}

export function levelForXp(xp: number): LevelInfo {
  const safe = Math.max(0, Math.floor(xp));
  const level = Math.floor(safe / LEVEL_STEP) + 1;
  const title = LEVEL_TITLES[Math.min(level - 1, LEVEL_TITLES.length - 1)];
  return {
    level,
    title,
    xp: safe,
    into: safe % LEVEL_STEP,
    span: LEVEL_STEP,
    nextAt: level * LEVEL_STEP,
  };
}

export function isBadgeEarned(score: number, total: number): boolean {
  return total > 0 && score / total >= BADGE_THRESHOLD - 1e-9;
}

export interface QuizSummary {
  xp: number;
  badges: number;
  completed: number;
  available: number;
  averagePct: number;
  bestPossibleXp: number;
  level: LevelInfo;
}

export function summarizeQuizProgress(
  quizzes: Record<string, Quiz>,
  progress: QuizProgress,
): QuizSummary {
  let xp = 0;
  let badges = 0;
  let completed = 0;
  let scoreSum = 0;
  let totalSum = 0;
  let bestPossibleXp = 0;
  for (const [id, quiz] of Object.entries(quizzes)) {
    bestPossibleXp += quiz.questions.length * FULL_XP;
    const rec = progress[id];
    if (!rec || !rec.completed) continue;
    xp += rec.bestXp || 0;
    if (rec.badgeEarned) badges += 1;
    completed += 1;
    scoreSum += rec.bestScore;
    totalSum += rec.total;
  }
  return {
    xp,
    badges,
    completed,
    available: Object.keys(quizzes).length,
    averagePct: totalSum > 0 ? Math.round((scoreSum / totalSum) * 100) : 0,
    bestPossibleXp,
    level: levelForXp(xp),
  };
}

export function nextRecord(
  prev: QuizRecord | undefined,
  chapterId: string,
  attempt: { score: number; total: number; xp: number; badgeEarned: boolean; missedConcepts: string[] },
): QuizRecord {
  return {
    chapterId,
    bestScore: Math.max(prev?.bestScore ?? 0, attempt.score),
    total: attempt.total,
    bestXp: Math.max(prev?.bestXp ?? 0, attempt.xp),
    attempts: (prev?.attempts ?? 0) + 1,
    badgeEarned: !!(prev?.badgeEarned || attempt.badgeEarned),
    lastAt: Date.now(),
    missedConcepts: attempt.missedConcepts,
    completed: true,
  };
}

/* ---------- deterministic shuffle (so a question keeps its layout between renders) ---------- */

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(arr: T[], seed: string): T[] {
  const rnd = mulberry32(hashString(seed));
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  // avoid presenting an order question already in its answer order
  return out;
}

export function shuffleForOrder<T>(arr: T[], seed: string, correctOrder: T[]): T[] {
  let out = seededShuffle(arr, seed);
  if (out.length > 1 && out.every((v, i) => v === correctOrder[i])) {
    out = out.slice(1).concat(out[0]);
  }
  return out;
}

/* ---------- answer checking + display helpers ---------- */

export type QuizResponse = string | boolean | string[] | Record<string, string> | null;

export function isResponseComplete(q: QuizQuestion, value: QuizResponse): boolean {
  switch (q.type) {
    case 'single':
      return typeof value === 'string' && value.length > 0;
    case 'tf':
      return typeof value === 'boolean';
    case 'multi':
      return Array.isArray(value) && value.length > 0;
    case 'order':
      return Array.isArray(value) && value.length === (q.items?.length || 0);
    case 'match':
      return (
        !!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        (q.items || []).every((it) => typeof (value as Record<string, string>)[it.id] === 'string' && !!(value as Record<string, string>)[it.id])
      );
    default:
      return false;
  }
}

export function isResponseCorrect(q: QuizQuestion, value: QuizResponse): boolean {
  switch (q.type) {
    case 'single':
      return value === q.answer;
    case 'tf':
      return value === q.answer;
    case 'multi': {
      const a = Array.isArray(value) ? value.slice().sort() : [];
      const b = Array.isArray(q.answer) ? (q.answer as string[]).slice().sort() : [];
      return a.length === b.length && a.every((v, i) => v === b[i]);
    }
    case 'order': {
      const b = Array.isArray(q.answer) ? (q.answer as string[]) : [];
      return Array.isArray(value) && value.length === b.length && value.every((v, i) => v === b[i]);
    }
    case 'match': {
      const val = (value || {}) as Record<string, string>;
      return (q.items || []).every((it) => val[it.id] === it.category);
    }
    default:
      return false;
  }
}

function optionText(q: QuizQuestion, id: string): string {
  return q.options?.find((o) => o.id === id)?.text || id;
}

function categoryLabel(q: QuizQuestion, id: string): string {
  return q.categories?.find((c) => c.id === id)?.label || id;
}

function itemText(q: QuizQuestion, id: string): string {
  return q.items?.find((it) => it.id === id)?.text || id;
}

export function formatCorrectAnswer(q: QuizQuestion): string {
  switch (q.type) {
    case 'single':
      return optionText(q, String(q.answer));
    case 'tf':
      return q.answer ? 'True' : 'False';
    case 'multi':
      return (Array.isArray(q.answer) ? q.answer : []).map((id) => optionText(q, String(id))).join('  ·  ');
    case 'order':
      return (Array.isArray(q.answer) ? q.answer : []).map((id) => itemText(q, String(id))).join('  →  ');
    case 'match':
      return (q.items || [])
        .map((it) => `${it.text.length > 60 ? it.text.slice(0, 57) + '…' : it.text} → ${categoryLabel(q, String(it.category))}`)
        .join('   ·   ');
    default:
      return '';
  }
}

export function formatUserAnswer(q: QuizQuestion, value: QuizResponse): string {
  switch (q.type) {
    case 'single':
      return typeof value === 'string' ? optionText(q, value) : 'No answer';
    case 'tf':
      return typeof value === 'boolean' ? (value ? 'True' : 'False') : 'No answer';
    case 'multi': {
      const arr = Array.isArray(value) ? value : [];
      return arr.length ? arr.map((id) => optionText(q, String(id))).join('  ·  ') : 'No answer';
    }
    case 'order': {
      const arr = Array.isArray(value) ? value : [];
      return arr.length ? arr.map((id) => itemText(q, String(id))).join('  →  ') : 'No answer';
    }
    case 'match': {
      const val = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, string>;
      return (q.items || [])
        .map((it) => `${it.text.length > 60 ? it.text.slice(0, 57) + '…' : it.text} → ${val[it.id] ? categoryLabel(q, val[it.id]) : '—'}`)
        .join('   ·   ');
    }
    default:
      return '';
  }
}
