import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowDownWideNarrow, ArrowUpRight, BookOpen, Check, ChevronRight, Download, Ellipsis,
  FileText, ListTree, LoaderCircle, Pencil, Plus, Search, Trash2, X,
} from 'lucide-react';
import { editBook, fetchLibrary, fetchNarration, importBook, readerUrl, removeBook, scanBooksFolder } from './api';
import type { LibraryBook, LibrarySnapshot, NarrationStatus } from './types';
import { LibrarySidebar } from './components/LibrarySidebar';
import { fmtDuration } from './lib/text';
import './bookshelf.css';

type BookAction = { kind: 'edit' | 'remove'; book: LibraryBook };
const emptyFolder: LibrarySnapshot['folder'] = { name: 'books', syncing: false, errors: [] };

function BookDialog({ action, onClose, onSaved }: {
  action: BookAction;
  onClose: () => void;
  onSaved: (book: LibraryBook | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(action.book.title);
  const [subtitle, setSubtitle] = useState(action.book.subtitle || '');
  const [authors, setAuthors] = useState(action.book.authors || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const removing = action.kind === 'remove';

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (removing) {
        await removeBook(action.book.id);
        onSaved(null);
      } else {
        onSaved(await editBook(action.book.id, title, authors, subtitle));
      }
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="library-dialog" aria-labelledby="book-dialog-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <form onSubmit={submit}>
        <div className="dialog-heading">
          <h2 id="book-dialog-title">{removing ? 'Remove book' : 'Edit book details'}</h2>
          <button className="library-icon-button" type="button" aria-label="Close" onClick={onClose} disabled={busy}><X size={19} /></button>
        </div>
        {removing ? (
          <p>
            Remove <strong>{action.book.title}</strong> and its reading progress from the library?
            {action.book.origin === 'folder' && ' The original stays in the books folder.'}
          </p>
        ) : (
          <>
            <label>Title<input autoFocus required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
            <label>Subtitle<input maxLength={200} value={subtitle} onChange={(event) => setSubtitle(event.target.value)} /></label>
            <label>Author<input maxLength={200} value={authors} onChange={(event) => setAuthors(event.target.value)} /></label>
          </>
        )}
        {error && <p className="library-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="library-secondary" type="button" autoFocus={removing} disabled={busy} onClick={onClose}>Cancel</button>
          <button className={removing ? 'library-delete' : 'library-primary'} type="submit" disabled={busy || (!removing && !title.trim())}>
            {removing ? 'Remove book' : 'Save changes'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function ReadingDetails({ book, audioPercent, onAction }: {
  book: LibraryBook;
  audioPercent: number | null;
  onAction: (action: BookAction) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const options = useRef<HTMLDivElement>(null);
  const contents = book.contents || [];
  const currentChapter = contents.find((chapter) => chapter.id === book.resumeChapterId);
  const progress = book.progress;
  const percent = progress?.percent || 0;
  const finished = !!progress?.finished || percent === 100;

  useEffect(() => {
    if (!menuOpen) return;
    function closeMenu(event: PointerEvent) {
      if (!options.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        options.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('pointerdown', closeMenu);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeMenu);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);

  function manage(kind: BookAction['kind']) {
    setMenuOpen(false);
    onAction({ kind, book });
  }

  return (
    <aside id="book-preview" className="library-details" aria-labelledby="book-preview-title" tabIndex={-1}>
      <div className="details-header">
        <div className="details-file">
          <FileText size={14} />
          <span>{book.format || 'Book'}</span>
          {book.pageCount && <span>{book.pageCount} pages</span>}
        </div>
        {(book.sourceUrl || !book.builtin) && (
          <div className="library-menu" ref={options}>
            <button className="library-icon-button" aria-label="Book options" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
              <Ellipsis size={21} />
            </button>
            {menuOpen && (
              <div className="library-menu-popover">
                {book.viewUrl && <a href={book.viewUrl} target="_blank" rel="noreferrer"><ArrowUpRight size={15} /> View original PDF</a>}
                {book.sourceUrl && <a href={book.sourceUrl} download><Download size={15} /> Download file</a>}
                {!book.builtin && (
                  <>
                    <button onClick={() => manage('edit')}><Pencil size={15} /> Edit book details</button>
                    <button className="library-menu-remove" onClick={() => manage('remove')}><Trash2 size={15} /> Remove from library</button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <h2 id="book-preview-title">{book.title}</h2>
      {book.subtitle && <p className="details-subtitle">{book.subtitle}</p>}
      {book.authors && <p className="details-author">{book.authors}</p>}
      <a className="library-primary details-read" href={readerUrl(book.id)}>
        <BookOpen size={16} /> {finished ? 'Read again' : book.lastReadAt ? 'Continue reading' : 'Start reading'}
      </a>
      {currentChapter && !finished && <p className="details-resume">Last opened {currentChapter.title}</p>}
      {progress && (
        <section className="details-progress" aria-label="Reading progress">
          <div className="details-progress-head">
            <h3>Reading progress</h3>
            <strong>{percent}%{finished ? ' · Finished' : ''}</strong>
          </div>
          <progress max={100} value={percent} aria-label={`Reading progress: ${percent}%`} />
          <dl className="details-stats">
            <div><dt>Pages</dt><dd>{progress.pagesTotal > 0 ? `${progress.pagesRead} of ${progress.pagesTotal} read` : '—'}</dd></div>
            <div><dt>Pages left</dt><dd>{progress.pagesTotal > 0 ? progress.pagesLeft : '—'}</dd></div>
            <div><dt>Chapters done</dt><dd>{progress.chaptersDone} of {progress.chaptersTotal}</dd></div>
            <div><dt>Time read</dt><dd>{progress.secondsRead > 0 ? fmtDuration(progress.secondsRead) : '—'}</dd></div>
            <div><dt>Bookmarks</dt><dd>{progress.bookmarks}</dd></div>
            <div><dt>Audio generated</dt><dd>{audioPercent !== null ? `${audioPercent}%` : '—'}</dd></div>
          </dl>
        </section>
      )}
      {contents.length > 0 && (
        <div className="details-contents">
          <h3>Table of contents</h3>
          <ol>
            {contents.map((chapter) => (
              <li key={chapter.id}>
                <a href={readerUrl(book.id, chapter.id)}>
                  <span className="details-chapter-number">{chapter.number || ''}</span>
                  <span>{chapter.title}</span><ChevronRight size={14} />
                </a>
              </li>
            ))}
          </ol>
        </div>
      )}
    </aside>
  );
}

function BookCover({ book }: { book: LibraryBook }) {
  const [unavailable, setUnavailable] = useState(false);
  return book.coverUrl && !unavailable ? (
    <img src={book.coverUrl} alt="" onError={() => setUnavailable(true)} />
  ) : (
    <span className="cover-fallback">
      <BookOpen size={21} strokeWidth={1.5} />
      <span>{book.title}</span>
    </span>
  );
}

export default function Bookshelf() {
  const fileInput = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const requestNumber = useRef(0);
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [folder, setFolder] = useState(emptyFolder);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('title');
  const [group, setGroup] = useState<'all' | 'reading' | 'finished'>('all');
  const [selectedId, setSelectedId] = useState('');
  const [action, setAction] = useState<BookAction | null>(null);
  const [narration, setNarration] = useState<NarrationStatus | null>(null);

  const refresh = useCallback(async () => {
    const request = ++requestNumber.current;
    try {
      const [snapshot, audio] = await Promise.all([
        fetchLibrary(),
        fetchNarration().catch(() => null),
      ]);
      if (request === requestNumber.current) {
        setBooks(snapshot.books);
        setFolder(snapshot.folder || emptyFolder);
        if (audio) setNarration(audio);
      }
      return snapshot.folder?.syncing;
    } catch (cause) {
      if (request === requestNumber.current) setError((cause as Error).message);
      return false;
    } finally {
      if (request === requestNumber.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    let active = true;
    let running = false;
    async function tick() {
      if (!active || running) return;
      running = true;
      window.clearTimeout(timer);
      if (!document.hidden) await refresh();
      running = false;
      if (active) timer = window.setTimeout(tick, 10000);
    }
    function focusSearch(event: KeyboardEvent) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.target as HTMLElement)?.closest('input, select, textarea, dialog, [contenteditable]')) return;
      event.preventDefault();
      search.current?.focus();
    }
    void tick();
    window.addEventListener('focus', tick);
    window.addEventListener('pageshow', tick);
    document.addEventListener('visibilitychange', tick);
    document.addEventListener('keydown', focusSearch);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener('focus', tick);
      window.removeEventListener('pageshow', tick);
      document.removeEventListener('visibilitychange', tick);
      document.removeEventListener('keydown', focusSearch);
    };
  }, [refresh]);

  useEffect(() => {
    if (!folder.syncing) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 850);
    return () => window.clearInterval(timer);
  }, [folder.syncing, refresh]);

  async function syncFolder() {
    setError('');
    setFolder((current) => ({ ...current, syncing: true }));
    try {
      await scanBooksFolder();
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
      setFolder((current) => ({ ...current, syncing: false }));
    }
  }

  async function upload(file: File) {
    setUploading(file.name);
    setError('');
    setNotice('');
    try {
      const book = await importBook(file);
      setBooks((current) => [book, ...current.filter((entry) => entry.id !== book.id)]);
      setGroup('all');
      setSelectedId(book.id);
      setQuery('');
      setNotice(`${book.title} is in your library.`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setUploading('');
    }
  }

  const term = query.trim().toLocaleLowerCase();
  const currentlyReading = books.filter((book) => book.lastReadAt);
  const finishedBooks = books.filter((book) => book.progress?.finished || book.progress?.percent === 100);
  const groupBooks = group === 'reading' ? currentlyReading : group === 'finished' ? finishedBooks : books;
  const visible = groupBooks
    .filter((book) => [book.title, book.authors, book.subtitle].some((text) => text?.toLocaleLowerCase().includes(term)))
    .sort((first, second) => sort === 'title'
      ? first.title.localeCompare(second.title)
      : (second.lastReadAt || second.addedAt || 0) - (first.lastReadAt || first.addedAt || 0));
  const selected = visible.find((book) => book.id === selectedId) || visible[0];
  const bookCount = `${visible.length} ${visible.length === 1 ? 'book' : 'books'}`;
  const audioPercentFor = (bookId: string): number | null => {
    const entry = narration?.books.find((item) => item.id === bookId);
    return entry && entry.sectionsTotal > 0
      ? Math.round((entry.sectionsReady / entry.sectionsTotal) * 100)
      : null;
  };

  function showDetails(bookId: string) {
    setSelectedId(bookId);
    window.requestAnimationFrame(() => {
      const preview = document.getElementById('book-preview');
      preview?.focus({ preventScroll: true });
      if (window.matchMedia('(max-width: 1070px)').matches) {
        preview?.scrollIntoView({ block: 'start' });
      }
    });
  }

  return (
    <div className="library-shell">
      <LibrarySidebar page="library" group={group} counts={{ all: books.length, reading: currentlyReading.length, finished: finishedBooks.length }}
        chooseGroup={(next) => { setGroup(next); setQuery(''); }} folder={folder} sync={() => void syncFolder()} />

      <header className="library-toolbar">
        <label className="library-search">
          <Search size={17} />
          <input ref={search} type="search" aria-label="Search books" placeholder="Search books" value={query} onChange={(event) => setQuery(event.target.value)} />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <button className="library-primary" onClick={() => fileInput.current?.click()} disabled={!!uploading}>
          {uploading ? <LoaderCircle className="spin" size={17} /> : <Plus size={18} />} Add book
        </button>
        <input ref={fileInput} type="file" accept=".pdf,.epub,application/pdf,application/epub+zip" hidden onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file && !uploading) void upload(file);
        }} />
      </header>

      <main className="library-workspace">
        <section className="library-collection" aria-labelledby="library-heading">
          <h1 id="library-heading">{group === 'reading' ? 'Reading' : group === 'finished' ? 'Finished' : 'Library'}</h1>
          <div className="collection-toolbar">
            <p>{loading ? 'Loading…' : bookCount}</p>
            <label><ArrowDownWideNarrow size={16} /><select aria-label="Sort books" value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="title">Title</option>
              <option value="recent">Recent activity</option>
            </select></label>
          </div>
          {uploading && <p className="library-message" role="status">Importing {uploading}…</p>}
          {notice && <p className="library-message" role="status">{notice}</p>}
          {error && <p className="library-error" role="alert">{error}</p>}
          {folder.errors.length > 0 && (
            <div className="library-error" role="alert">
              <p>Some files could not be added.</p>
              <ul>{folder.errors.map((entry) => <li key={entry.fileName}>{entry.fileName}. {entry.message}</li>)}</ul>
            </div>
          )}
          {visible.length > 0 ? (
            <ul className="collection-books">
              {visible.map((book) => {
                const progress = book.progress;
                const percent = progress?.percent || 0;
                const finished = !!progress?.finished || percent === 100;
                return (
                  <li key={book.id} className={book.id === selected?.id ? 'selected' : ''}>
                    <a className="collection-reader" href={readerUrl(book.id)} aria-label={`Open ${book.title}`}>
                      <span className="collection-cover">
                        <BookCover key={book.coverUrl || book.id} book={book} />
                      </span>
                      <h2>{book.title}</h2>
                      {book.authors && <p>{book.authors}</p>}
                      {progress && percent > 0 && (
                        <div className="collection-progress" aria-label={`${percent}% read`}>
                          <div>
                            <progress max={100} value={percent} />
                            <span>{percent}%</span>
                          </div>
                          <small>
                            {finished ? 'Finished' : progress.pagesTotal > 0
                              ? `${progress.pagesLeft} ${progress.pagesLeft === 1 ? 'page' : 'pages'} left`
                              : `${progress.chaptersDone}/${progress.chaptersTotal} chapters`}
                          </small>
                        </div>
                      )}
                    </a>
                    <button type="button" className="collection-details" aria-label={`Details for ${book.title}`}
                      aria-controls="book-preview" aria-pressed={book.id === selected?.id} onClick={() => showDetails(book.id)}>
                      <ListTree size={15} aria-hidden="true" /> Details
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : !loading && (
            <div className="library-empty">
              {folder.syncing ? <LoaderCircle className="spin" size={27} /> : <BookOpen size={29} strokeWidth={1.4} />}
              <h2>{term ? 'No matching books' : folder.syncing ? 'Adding books from your folder' : group === 'reading' ? 'Nothing started yet' : group === 'finished' ? 'No finished books yet' : 'Your library is empty'}</h2>
              {term ? <button className="library-secondary" onClick={() => setQuery('')}>Clear search</button> : !folder.syncing && (
                group !== 'all' ? <button className="library-secondary" onClick={() => setGroup('all')}>Browse all books</button>
                  : <p>Drop PDF or EPUB files into the books folder, or use Add book.</p>
              )}
            </div>
          )}
        </section>

        {selected && <ReadingDetails key={selected.id} book={selected} audioPercent={audioPercentFor(selected.id)} onAction={setAction} />}
      </main>

      {action && <BookDialog action={action} onClose={() => setAction(null)} onSaved={(book) => {
        setBooks((current) => book ? current.map((entry) => entry.id === book.id ? book : entry) : current.filter((entry) => entry.id !== action.book.id));
        setNotice(book ? `Saved changes to ${book.title}.` : `Removed ${action.book.title}.`);
        setAction(null);
      }} />}
    </div>
  );
}
