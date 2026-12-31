import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Contrast, Download, Flower2, Headphones, LoaderCircle, Moon, Sparkles, Sun, SwatchBook, TreePine, Waves } from 'lucide-react';
import { useAppearance } from './appearance';
import { fetchNarration, queueNarration, readerUrl } from './api';
import { LibrarySidebar } from './components/LibrarySidebar';
import type { NarrationBook, NarrationStatus, Theme } from './types';
import './settings.css';

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'sepia', label: 'Sepia', icon: SwatchBook },
  { value: 'midnight', label: 'Midnight', icon: Sparkles },
  { value: 'ocean', label: 'Ocean', icon: Waves },
  { value: 'forest', label: 'Forest', icon: TreePine },
  { value: 'rose', label: 'Rose', icon: Flower2 },
  { value: 'contrast', label: 'High contrast', icon: Contrast },
] as const;

function BookNarration({ book, disabled, generate }: {
  book: NarrationBook;
  disabled: boolean;
  generate: (id: string) => void;
}) {
  const percent = book.sectionsTotal ? Math.round((book.sectionsReady / book.sectionsTotal) * 100) : 0;
  const remaining = Math.max(0, book.sectionsTotal - book.sectionsReady);
  const blockPercent = book.current?.total ? Math.round((book.current.done / book.current.total) * 100) : 0;
  const status = book.phase === 'complete' ? 'Saved'
    : book.phase === 'queued' ? 'Queued'
    : book.phase === 'generating' ? 'Generating'
    : book.phase === 'error' ? 'Needs attention'
    : 'Ready to generate';

  return (
    <li className="narration-book">
      <div className="narration-book-head">
        <div>
          <h3><a href={readerUrl(book.id)}>{book.title}</a></h3>
          <p>{book.engine} <span aria-hidden="true">·</span> {book.sectionsReady} of {book.sectionsTotal} chapters / sections ready</p>
        </div>
        {book.phase === 'complete' ? <span className="narration-saved"><Check size={15} /> {status}</span>
          : book.phase === 'queued' || book.phase === 'generating' ? (
            <span className="narration-status">
              {book.phase === 'generating' && <LoaderCircle size={14} className="spin" />}{status}
            </span>
          ) : (
            <button type="button" className="library-secondary" disabled={disabled || !book.sectionsTotal}
              aria-label={`${book.phase === 'error' ? 'Retry' : 'Generate'} narration for ${book.title}`}
              onClick={() => generate(book.id)}>{book.phase === 'error' ? 'Retry' : 'Generate'}</button>
          )}
      </div>
      {book.sectionsTotal > 0 && (
        <>
          <div className="narration-meter">
            <span><strong>{percent}%</strong> audio generated</span>
            <span>{remaining > 0 ? `${remaining} left` : 'Complete'}</span>
          </div>
          <progress className="narration-progress" aria-label={`Audio generated for ${book.title}: ${percent}%`}
            max={100} value={percent} />
        </>
      )}
      {book.phase === 'generating' && book.current && (
        <p className="narration-current">
          {book.current.title} <span aria-hidden="true">·</span> {book.current.done} of {book.current.total} text blocks ({blockPercent}%)
        </p>
      )}
      {book.error && <p className="library-error" role="alert">{book.error}</p>}
      {book.chapters.length > 0 && (
        <details className="narration-downloads">
          <summary><Download size={14} /> Download saved audio</summary>
          <ul>
            {book.chapters.map((chapter) => (
              <li key={chapter.id}>
                <a href={chapter.downloadUrl} download={`${chapter.title.replace(/[\\/:*?"<>|]/g, ' ')}.flac`}>
                  {chapter.title} <Download size={13} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export default function SettingsPage() {
  const { theme, choose, error: appearanceError } = useAppearance();
  const [narration, setNarration] = useState<NarrationStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestVersion = useRef(0);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const next = await fetchNarration();
      if (version === requestVersion.current) setNarration(next);
      return next;
    } catch (cause) {
      if (version === requestVersion.current) setError((cause as Error).message);
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    let timer: number;
    async function poll() {
      const next = await refresh();
      if (active) timer = window.setTimeout(poll, next?.books.some((book) => book.phase === 'generating' || book.phase === 'queued') ? 1600 : 9000);
    }
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [refresh]);

  async function generate(bookId?: string) {
    setBusy(true);
    setError('');
    try {
      await queueNarration(bookId);
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const waiting = !!narration?.books.some((book) => book.sectionsTotal > 0 && ['ready', 'error'].includes(book.phase));
  const totalReady = narration?.books.reduce((sum, book) => sum + book.sectionsReady, 0) || 0;
  const totalSections = narration?.books.reduce((sum, book) => sum + book.sectionsTotal, 0) || 0;
  const overallPercent = totalSections ? Math.round((totalReady / totalSections) * 100) : 0;
  const booksComplete = narration?.books.filter((book) => book.phase === 'complete').length || 0;
  const bookTotal = narration?.books.length || 0;

  return (
    <div className="library-shell settings-shell">
      <LibrarySidebar page="settings" />
      <header className="library-toolbar settings-toolbar">
        <a href="/" className="settings-library-link"><ArrowLeft size={17} /> Back to library</a>
      </header>
      <main className="settings-main">
        <h1>Settings</h1>
        <section className="settings-section" aria-labelledby="appearance-title">
          <h2 id="appearance-title">Appearance</h2>
          <fieldset className="appearance-field">
            <legend className="settings-sr-only">Color theme</legend>
            {THEMES.map(({ value, label, icon: Icon }) => (
              <label className="appearance-choice" key={value}>
                <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => choose(value as Theme)} />
                <span className={`theme-preview preview-${value}`} aria-hidden="true">
                  <i /><i /><i />
                </span>
                <span className="appearance-label"><Icon size={15} />{label}{theme === value && <Check size={15} />}</span>
              </label>
            ))}
          </fieldset>
          {appearanceError && <p className="library-error" role="alert">{appearanceError}</p>}
        </section>

        <section className="settings-section" aria-labelledby="narration-title">
          <div className="narration-heading">
            <div>
              <h2 id="narration-title">Offline narration</h2>
              <p><Headphones size={15} /> {narration?.engine || 'Kokoro'} · {narration?.voice || 'Michael'}{narration?.speed ? ` · ${narration.speed}×` : ''}</p>
            </div>
            {waiting && <button type="button" className="library-primary" disabled={busy || !narration?.configured} onClick={() => void generate()}>
              {busy ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />} Generate all
            </button>}
          </div>

          {error && <p className="library-error" role="alert">{error}</p>}
          {narration && !narration.configured && <p className="library-message">Set up the local voice with <code>./setup-narration.sh</code>.</p>}
          {!narration ? (
            <p className="library-message">Checking saved audio…</p>
          ) : narration.books.length ? (
            <>
              {totalSections > 0 && (
                <div className="narration-total" role="status">
                  <strong>{overallPercent}% audio generated</strong>
                  <progress max={100} value={overallPercent} aria-label={`Overall audio generated: ${overallPercent}%`} />
                  <span>{totalReady} / {totalSections} chapters · {booksComplete} / {bookTotal} books complete</span>
                </div>
              )}
              <ul className="narration-books">
                {narration.books.map((book) => (
                  <BookNarration key={book.id} book={book} disabled={busy || !narration.configured} generate={(id) => void generate(id)} />
                ))}
              </ul>
            </>
          ) : <p className="library-message">Add a book to generate narration.</p>}
        </section>

        <section className="settings-section" aria-labelledby="shortcuts-settings-title">
          <h2 id="shortcuts-settings-title">Keyboard shortcuts</h2>
          <p className="shortcut-intro">Use these while reading. The shortcut guide is also available from the keyboard button in the reader toolbar or by pressing <kbd>?</kbd>.</p>
          <dl className="shortcut-list">
            <div><dt><kbd>Space</kbd></dt><dd>Pass to the next sentence while reading aloud</dd></div>
            <div><dt><kbd>Shift</kbd> + <kbd>Space</kbd></dt><dd>Previous sentence</dd></div>
            <div><dt><kbd>P</kbd></dt><dd>Start read-aloud, or play / pause</dd></div>
            <div><dt><kbd>J</kbd></dt><dd>Jump to the paragraph being read aloud</dd></div>
            <div><dt><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd></dt><dd>Search in the current chapter</dd></div>
            <div><dt><kbd>?</kbd></dt><dd>Open the keyboard shortcut guide</dd></div>
            <div><dt><kbd>Esc</kbd></dt><dd>Close dialogs, search, or settings panels</dd></div>
          </dl>
        </section>
      </main>
    </div>
  );
}
