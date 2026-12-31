export interface TableCell {
  th: boolean;
  html: string;
  empty?: boolean;
}

export interface Block {
  t: string;
  id: string;
  html?: string;
  text?: string;
  cls?: string;
  items?: any[];
  blocks?: Block[];
  kind?: string;
  title_html?: string | null;
  caption_html?: string;
  caption?: string;
  src?: string;
  w?: number;
  h?: number;
  fig_id?: string;
  rows?: TableCell[][];
  sec?: string | null;
  [k: string]: any;
}

export interface Chapter {
  id: string;
  number: string;
  title: string;
  part: string;
  section?: 'front' | 'chapter' | 'back';
  start_page?: number;
  end_page?: number;
  start_label?: string;
  end_label?: string;
  blocks: Block[];
}

export interface Book {
  title: string;
  subtitle?: string;
  authors?: string;
  coverUrl?: string;
  sourceUrl?: string;
  viewUrl?: string;
  startChapterId?: string;
  format?: 'PDF' | 'EPUB';
  hasExplainer?: boolean;
  imageOnlyPages?: number;
  pageCount?: number;
  chapters: Chapter[];
}

export type LibraryChapter = Pick<Chapter, 'id' | 'number' | 'title' | 'section' | 'start_page' | 'end_page'>;

export interface ProgressSummary {
  percent: number;
  pagesRead: number;
  pagesTotal: number;
  pagesLeft: number;
  chaptersDone: number;
  chaptersTotal: number;
  secondsRead: number;
  bookmarks: number;
  finished: boolean;
}

export interface ReadingStats extends ProgressSummary {
  minutesLeft: number;
  wordsLeft: number;
  audioPercent: number | null;
}

export interface LibraryBook {
  id: string;
  title: string;
  subtitle?: string;
  authors?: string;
  format?: 'PDF' | 'EPUB';
  chapterCount: number;
  pageCount?: number;
  imageOnlyPages?: number;
  coverUrl?: string | null;
  sourceUrl?: string | null;
  viewUrl?: string | null;
  origin?: 'folder' | 'upload';
  startChapterId?: string;
  resumeChapterId?: string | null;
  contents?: LibraryChapter[];
  addedAt?: number;
  lastReadAt?: number | null;
  progress?: ProgressSummary;
  builtin?: boolean;
}

export interface LibrarySnapshot {
  books: LibraryBook[];
  folder: {
    name: string;
    syncing: boolean;
    errors: { fileName: string; message: string }[];
  };
}

export interface Bookmark {
  blockId: string;
  index: number;
  snippet: string;
  createdAt: number;
}

export interface ProgressState {
  chapterId: string;
  blockIndex: number;
  furthestIndex: number;
  activeBlockId: string | null;
  percent: number;
  secondsRead: number;
  bookmarks: Bookmark[];
  readSections?: string[];
  unreadSections?: string[];
  updatedAt?: number;
  /** manually marked as finished by the reader */
  done?: boolean;
  completedAt?: number;
}

export interface Settings {
  theme: Theme;
  font: 'serif' | 'sans';
  fontSize: number;
  lineHeight: number;
  width: number;
  followTts: boolean;
}

export type Theme = 'light' | 'dark' | 'sepia' | 'midnight' | 'ocean' | 'forest' | 'rose' | 'contrast';

export interface NarrationBook {
  id: string;
  title: string;
  phase: 'ready' | 'queued' | 'generating' | 'complete' | 'error';
  sectionsReady: number;
  sectionsTotal: number;
  chapters: { id: string; title: string; downloadUrl: string }[];
  current?: { title: string; done: number; total: number } | null;
  error?: string | null;
  engine: string;
  device?: string | null;
}

export interface NarrationStatus {
  configured: boolean;
  engine: string;
  voice: string;
  speed: number;
  books: NarrationBook[];
}
export interface VoiceInfo {
  id: string;
  name: string;
  lang: string;
  desc: string;
}

export interface TtsStatusInfo {
  state: 'idle' | 'loading' | 'ready' | 'error';
  device: string | null;
  dtype?: string | null;
  error?: string | null;
  loading_seconds?: number | null;
  voices: VoiceInfo[];
  languages: string[];
  default_voice: string;
  default_language: string;
  cached_segments?: number;
  live_tts?: boolean;
}

export interface SectionInfo {
  blockId: string;
  blockIndex: number;
  level: number;
  text: string;
}

export interface SearchItem {
  blockId: string;
  blockIndex: number;
  text: string;
  heading: string;
}

export interface ManifestSegment {
  i: number;
  text: string;
  raw: string;
  start: number;
  end: number;
}

export interface ManifestBlock {
  id: string;
  file: string;
  duration: number;
  segments: ManifestSegment[];
}

export interface AudioManifest {
  chapterId: string;
  voice: string;
  engine?: string;
  language: string;
  sample_rate?: number;
  blocks: ManifestBlock[];
}

/* ---------- interactive end-of-chapter quizzes ---------- */

export type QuizQuestionType = 'single' | 'tf' | 'multi' | 'order' | 'match';

export interface QuizOption {
  id: string;
  text: string;
}

export interface QuizCategory {
  id: string;
  label: string;
}

export interface QuizItem {
  id: string;
  text: string;
  category?: string;
}

export interface QuizQuestion {
  id: string;
  type: QuizQuestionType;
  concept: string;
  prompt: string;
  options?: QuizOption[];
  categories?: QuizCategory[];
  items?: QuizItem[];
  /** single: option id · tf: boolean · multi: option ids · order: item ids in correct order · match: category per item is on items[] */
  answer: string | boolean | string[];
  hint: string;
  explanation: string;
}

export interface Quiz {
  chapterId: string;
  badge: string;
  minutes?: number;
  concepts: string[];
  questions: QuizQuestion[];
}

export interface QuizRecord {
  chapterId: string;
  bestScore: number;
  total: number;
  bestXp: number;
  attempts: number;
  badgeEarned: boolean;
  lastAt: number;
  missedConcepts?: string[];
  completed?: boolean;
}

export type QuizProgress = Record<string, QuizRecord>;
