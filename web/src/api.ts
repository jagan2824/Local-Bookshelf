import type { Book, LibraryBook, LibrarySnapshot, NarrationStatus, ProgressState, Quiz, QuizProgress, Theme, TtsStatusInfo } from './types';

async function parseError(r: Response): Promise<string> {
  try {
    const j = await r.json();
    return typeof j.detail === 'string' ? j.detail : j.error || r.statusText;
  } catch {
    return r.statusText || `HTTP ${r.status}`;
  }
}

export const BUILTIN_BOOK = 'evals-for-ai-engineers';

export function readerUrl(bookId: string, chapterId?: string): string {
  const path = `/read/${encodeURIComponent(bookId)}`;
  return chapterId ? `${path}?chapter=${encodeURIComponent(chapterId)}` : path;
}

function bookEndpoint(bookId: string, endpoint: 'book' | 'progress'): string {
  return bookId === BUILTIN_BOOK ? `/api/${endpoint}` : `/api/library/${encodeURIComponent(bookId)}/${endpoint}`;
}

export async function fetchLibrary(): Promise<LibrarySnapshot> {
  const response = await fetch('/api/library', { cache: 'no-store' });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

export async function scanBooksFolder(): Promise<void> {
  const response = await fetch('/api/library/sync', { method: 'POST' });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function fetchAppearance(): Promise<Theme | undefined> {
  const response = await fetch('/api/appearance', { cache: 'no-store' });
  if (!response.ok) throw new Error(await parseError(response));
  return (await response.json()).theme;
}

export async function saveAppearance(theme: Theme): Promise<void> {
  const response = await fetch('/api/appearance', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme }),
    keepalive: true,
  });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function fetchNarration(): Promise<NarrationStatus> {
  const response = await fetch('/api/narration', { cache: 'no-store' });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

export async function queueNarration(bookId?: string): Promise<void> {
  const response = await fetch('/api/narration', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bookId ? { bookIds: [bookId] } : {}),
  });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function importBook(file: File): Promise<LibraryBook> {
  const response = await fetch(`/api/library?filename=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

export async function editBook(id: string, title: string, authors: string, subtitle: string): Promise<LibraryBook> {
  const response = await fetch(`/api/library/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, authors, subtitle }),
  });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

export async function removeBook(id: string): Promise<void> {
  const response = await fetch(`/api/library/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function fetchBook(bookId: string): Promise<Book> {
  const r = await fetch(bookEndpoint(bookId, 'book'));
  if (!r.ok) throw new Error(await parseError(r));
  return r.json();
}

export async function fetchProgress(bookId: string): Promise<Partial<ProgressState> | null> {
  try {
    const r = await fetch(bookEndpoint(bookId, 'progress'), { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    return j && typeof j === 'object' && Object.keys(j).length ? j : null;
  } catch {
    return null;
  }
}

export async function saveProgress(bookId: string, p: ProgressState): Promise<void> {
  try {
    await fetch(bookEndpoint(bookId, 'progress'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
      keepalive: true,
    });
  } catch {
    /* offline — ignore */
  }
}

export function beaconProgress(bookId: string, p: ProgressState) {
  try {
    const blob = new Blob([JSON.stringify(p)], { type: 'application/json' });
    navigator.sendBeacon(bookEndpoint(bookId, 'progress'), blob);
  } catch {
    /* ignore */
  }
}

export async function fetchQuizzes(): Promise<Record<string, Quiz>> {
  try {
    const r = await fetch('/api/quizzes');
    if (!r.ok) return {};
    const j = await r.json();
    return (j && j.quizzes && typeof j.quizzes === 'object' ? j.quizzes : {}) as Record<string, Quiz>;
  } catch {
    return {};
  }
}

export async function fetchQuizProgress(): Promise<QuizProgress> {
  try {
    const r = await fetch('/api/quiz-progress');
    if (!r.ok) return {};
    const j = await r.json();
    return (j && typeof j === 'object' && !Array.isArray(j) ? j : {}) as QuizProgress;
  } catch {
    return {};
  }
}

export async function saveQuizProgress(p: QuizProgress): Promise<void> {
  try {
    await fetch('/api/quiz-progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
      keepalive: true,
    });
  } catch {
    /* offline — ignore */
  }
}

export async function fetchTtsStatus(): Promise<TtsStatusInfo | null> {
  try {
    const r = await fetch('/api/tts/status');
    if (!r.ok) return null;
    return r.json();
  } catch {
    return null;
  }
}

export async function fetchTtsAudio(text: string, voice: string, language: string): Promise<Blob> {
  const r = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice, language }),
  });
  if (!r.ok) throw new Error(await parseError(r));
  return r.blob();
}
