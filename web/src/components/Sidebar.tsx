import { useEffect, useRef, useState } from 'react';
import { BookOpen, BookOpenCheck, Bookmark as BookmarkIcon, Check, ChevronRight, GraduationCap, X } from 'lucide-react';
import type { Book, Bookmark, Chapter, QuizProgress, ReadingStats, SectionInfo } from '../types';
import { fmtDuration } from '../lib/text';

interface Props {
  open: boolean;
  onClose: () => void;
  book: Book;
  chapter: Chapter;
  sections: SectionInfo[];
  activeSecId: string | null;
  percent: number;
  furthestIndex: number;
  bookmarks: Bookmark[];
  chapterPercents: Record<string, number>;
  chapterDone: Record<string, boolean>;
  readSections: string[];
  unreadSections: string[];
  stats: ReadingStats;
  quizProgress: QuizProgress;
  hasQuiz: boolean;
  hasQuizzes: boolean;
  onOpenDashboard: () => void;
  onNavigate: (blockId: string) => void;
  onRemoveBookmark: (blockId: string) => void;
  onSelectChapter: (chapterId: string) => void;
  onToggleChapterRead: (chapterId: string, currentlyRead?: boolean) => void;
  onToggleSectionRead: (blockId: string, currentlyRead: boolean) => void;
}

export function Sidebar({
  open, onClose, book, chapter, sections, activeSecId, percent, furthestIndex, bookmarks,
  chapterPercents, chapterDone, readSections, unreadSections, stats, quizProgress, hasQuiz, hasQuizzes,
  onOpenDashboard, onNavigate, onRemoveBookmark, onSelectChapter, onToggleChapterRead, onToggleSectionRead,
}: Props) {
  const [view, setView] = useState<'contents' | 'bookmarks'>('contents');
  const sidebar = useRef<HTMLElement>(null);
  const activeChapter = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (sidebar.current) sidebar.current.inert = !open;
  }, [open]);
  useEffect(() => {
    if (open && view === 'contents') activeChapter.current?.scrollIntoView({ block: 'nearest' });
  }, [chapter.id, open, view]);

  function closeOnMobile() {
    if (window.innerWidth <= 1000) onClose();
  }

  function go(id: string) {
    onNavigate(id);
    closeOnMobile();
  }

  function goToQuiz() {
    const quiz = document.getElementById('chapter-quiz');
    if (quiz) window.scrollTo({ top: quiz.getBoundingClientRect().top + window.scrollY - 85, behavior: 'smooth' });
    closeOnMobile();
  }

  return (
    <>
      <div className={`sidebar-scrim ${open ? 'show' : ''}`} onClick={onClose} />
      <aside ref={sidebar} className={`sidebar reader-sidebar ${open ? 'open' : ''}`} aria-label="Book navigation">
        <div className="reader-sidebar-header">
          <div className="reader-book-identity">
            {book.coverUrl ? <img src={book.coverUrl} alt="" /> : <BookOpen size={25} />}
            <div>
              <strong>{book.title}</strong>
              {book.authors && <span>{book.authors}</span>}
            </div>
            <button className="icon-btn side-close" type="button" onClick={onClose} aria-label="Close sidebar"><X size={17} /></button>
          </div>
          <div className="reader-book-progress">
            <div><span>Book progress</span><span>{stats.percent}%{stats.finished ? ' · Finished' : ''}</span></div>
            <progress max={100} value={stats.percent} aria-label={`Book progress: ${stats.percent}%`} />
            {stats.pagesTotal > 0 && (
              <div className="reader-progress-pages">
                <span>{stats.pagesRead} of {stats.pagesTotal} pages read</span>
                <span>{stats.pagesLeft} left</span>
              </div>
            )}
          </div>
          <div className="reader-book-stats" aria-label="Reading statistics">
            <div>
              <strong>{stats.pagesTotal > 0 ? stats.pagesLeft : '—'}</strong>
              <span>pages left</span>
            </div>
            <div>
              <strong>{stats.minutesLeft > 0 ? fmtDuration(stats.minutesLeft * 60) : 'Done'}</strong>
              <span>time left</span>
            </div>
            <div>
              <strong>{stats.chaptersDone}/{stats.chaptersTotal}</strong>
              <span>chapters done</span>
            </div>
            <div>
              <strong>{stats.audioPercent !== null ? `${stats.audioPercent}%` : '—'}</strong>
              <span>audio ready</span>
            </div>
          </div>
          <p className="reader-book-meta">
            {stats.secondsRead > 0 ? `${fmtDuration(stats.secondsRead)} read` : 'Not started'} · {stats.bookmarks} {stats.bookmarks === 1 ? 'bookmark' : 'bookmarks'}
          </p>
          <div className="reader-sidebar-switch" role="group" aria-label="Navigation view">
            <button type="button" aria-pressed={view === 'contents'} onClick={() => setView('contents')}>Contents</button>
            <button type="button" aria-pressed={view === 'bookmarks'} onClick={() => setView('bookmarks')}>Bookmarks</button>
          </div>
        </div>

        <div className="reader-sidebar-body">
          {view === 'contents' ? (
            <nav aria-label="Table of contents">
              <ol className="reader-chapter-list">
                {book.chapters.map((entry) => {
                  const current = entry.id === chapter.id;
                  const pct = current ? percent : chapterPercents[entry.id] || 0;
                  const done = !!chapterDone[entry.id];
                  const chapterRead = done || pct >= 100;
                  const chapterReadTitle = done ? 'Mark chapter as unread' : chapterRead ? 'Chapter read' : 'Mark chapter as read';
                  return (
                    <li key={entry.id}>
                      <div className="reader-chapter-row">
                        <button type="button" className={`reader-chapter-link ${current ? 'current' : ''}`}
                          ref={current ? activeChapter : undefined}
                          aria-current={current ? 'location' : undefined}
                          onClick={() => { onSelectChapter(entry.id); closeOnMobile(); }}>
                          <span className="reader-chapter-index">{entry.number}</span>
                          <span>{entry.title}</span>
                          {!chapterRead && pct > 0 ? <small>{pct}%</small> : !chapterRead && current ? <ChevronRight size={13} /> : null}
                        </button>
                        <button type="button"
                          className={`reader-mark-button chapter ${chapterRead ? 'read' : ''}`}
                          aria-pressed={chapterRead}
                          aria-label={chapterReadTitle}
                          title={chapterReadTitle}
                          onClick={() => onToggleChapterRead(entry.id, chapterRead)}>
                          <span className="mark-box">{chapterRead && <Check size={13} />}</span>
                        </button>
                      </div>
                      {current && sections.length > 0 && (
                        <ol className="reader-section-list">
                          {sections.map((section) => {
                            const isRead = !unreadSections.includes(section.blockId)
                              && (readSections.includes(section.blockId) || section.blockIndex <= furthestIndex);
                            const title = isRead ? 'Mark topic as unread' : 'Mark topic as read';
                            return (
                              <li key={section.blockId} className={`depth-${section.level}`}>
                                <div className="reader-section-row">
                                  <button type="button" className="reader-section-link"
                                    aria-current={section.blockId === activeSecId ? 'location' : undefined}
                                    onClick={() => go(section.blockId)}>
                                    {section.text}
                                    {section.blockIndex <= furthestIndex && <span className="sr-only"> (reached)</span>}
                                  </button>
                                  <button type="button"
                                    className={`reader-mark-button section ${isRead ? 'read' : ''}`}
                                    aria-pressed={isRead}
                                    aria-label={`${title}: ${section.text}`}
                                    title={title}
                                    onClick={() => onToggleSectionRead(section.blockId, isRead)}>
                                    <span className="mark-box">{isRead && <Check size={11} />}</span>
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </li>
                  );
                })}
              </ol>
            </nav>
          ) : (
            <div className="reader-bookmarks">
              <h2>Bookmarks in this chapter</h2>
              {bookmarks.length ? (
                <ul>
                  {bookmarks.map((bookmark) => (
                    <li key={bookmark.blockId}>
                      <button type="button" onClick={() => go(bookmark.blockId)}><BookmarkIcon size={14} />{bookmark.snippet}</button>
                      <button type="button" className="icon-btn" aria-label="Remove bookmark" onClick={() => onRemoveBookmark(bookmark.blockId)}><X size={14} /></button>
                    </li>
                  ))}
                </ul>
              ) : <p>Use Bookmark while reading to save a spot.</p>}
            </div>
          )}
        </div>

        {hasQuizzes && (
          <div className="reader-sidebar-learning">
            {hasQuiz && <button type="button" onClick={goToQuiz}>
              <BookOpenCheck size={16} /> Chapter quiz
              {quizProgress[chapter.id]?.completed && <small>{quizProgress[chapter.id].bestScore}/{quizProgress[chapter.id].total}</small>}
            </button>}
            <button type="button" onClick={onOpenDashboard}><GraduationCap size={16} /> Learning dashboard</button>
          </div>
        )}
      </aside>
    </>
  );
}
