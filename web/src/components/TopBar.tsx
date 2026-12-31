import { Keyboard, LibraryBig, PanelLeft, Search, SlidersHorizontal } from 'lucide-react';

interface Props {
  percent: number;
  bookTitle: string;
  chapterLabel: string;
  sidebarOpen: boolean;
  onMenu: () => void;
  onSearch: () => void;
  onSettings: () => void;
  onShortcuts: () => void;
  settingsOpen: boolean;
  shortcutsOpen: boolean;
}

export function TopBar({ percent, bookTitle, chapterLabel, sidebarOpen, onMenu, onSearch, onSettings, onShortcuts, settingsOpen, shortcutsOpen }: Props) {
  return (
    <header className="topbar reader-topbar">
      <div className="topbar-left">
        <a className="reader-library-link" href="/" aria-label="Back to bookshelf" title="Back to bookshelf">
          <LibraryBig size={17} /><span>Library</span>
        </a>
        <button className="icon-btn" onClick={onMenu} aria-label="Toggle contents" aria-expanded={sidebarOpen} title="Toggle contents">
          <PanelLeft size={18} />
        </button>
        <div className="crumbs">
          <span className="crumb-book">{bookTitle}</span>
          <span className="crumb-sep">/</span>
          <span className="crumb-ch">{chapterLabel}</span>
        </div>
      </div>
      <div className="topbar-right">
        <button className="search-pill" onClick={onSearch} aria-label="Search in chapter" title="Search in chapter (Ctrl+K)">
          <Search size={15} />
          <span className="sp-text">Find in chapter</span>
          <kbd>{navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
        </button>
        <button className={`icon-btn ${shortcutsOpen ? 'active' : ''}`} onClick={onShortcuts}
          aria-label="Keyboard shortcuts" aria-expanded={shortcutsOpen} title="Keyboard shortcuts (?)">
          <Keyboard size={17} />
        </button>
        <button className={`icon-btn ${settingsOpen ? 'active' : ''}`} onClick={onSettings}
          aria-label="Reading settings" aria-expanded={settingsOpen} title="Reading settings">
          <SlidersHorizontal size={17} />
        </button>
      </div>
      <div className="topbar-progress" aria-hidden="true">
        <span style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
      </div>
    </header>
  );
}
