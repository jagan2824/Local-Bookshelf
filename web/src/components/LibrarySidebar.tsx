import { BookCheck, BookOpen, FolderOpen, LibraryBig, RefreshCw, Settings2 } from 'lucide-react';

type Group = 'all' | 'reading' | 'finished';

export function LibrarySidebar({ page, group = 'all', counts, chooseGroup, folder, sync }: {
  page: 'library' | 'settings';
  group?: Group;
  counts?: { all: number; reading: number; finished: number };
  chooseGroup?: (group: Group) => void;
  folder?: { name: string; syncing: boolean };
  sync?: () => void;
}) {
  return (
    <aside className="library-sidebar">
      <a className="library-brand" href="/">
        <img src="/app-icons/bookshelf-192.png" alt="" /><span>Local Bookshelf</span>
      </a>
      <nav className="library-nav" aria-label="Bookshelf navigation">
        {page === 'library' && chooseGroup ? (
          <>
            <button className={group === 'all' ? 'current' : ''} aria-current={group === 'all' ? 'page' : undefined} onClick={() => chooseGroup('all')}>
              <LibraryBig size={18} /><span>All books</span><small>{counts?.all || 0}</small>
            </button>
            <button className={group === 'reading' ? 'current' : ''} aria-current={group === 'reading' ? 'page' : undefined} onClick={() => chooseGroup('reading')}>
              <BookOpen size={18} /><span>Reading</span><small>{counts?.reading || 0}</small>
            </button>
            <button className={group === 'finished' ? 'current' : ''} aria-current={group === 'finished' ? 'page' : undefined} onClick={() => chooseGroup('finished')}>
              <BookCheck size={18} /><span>Finished</span><small>{counts?.finished || 0}</small>
            </button>
          </>
        ) : <a href="/"><LibraryBig size={18} /><span>All books</span></a>}
        <a href="/settings" className={page === 'settings' ? 'current' : ''} aria-current={page === 'settings' ? 'page' : undefined}>
          <Settings2 size={18} /><span>Settings</span>
        </a>
      </nav>
      {folder && (
        <div className="library-folder">
          <FolderOpen size={19} />
          <div><strong>Books folder</strong><span>{folder.syncing ? 'Scanning for books…' : folder.name + '/'}</span></div>
          <button className="library-icon-button" type="button" aria-label="Scan books folder" title="Scan books folder" onClick={sync} disabled={folder.syncing}>
            <RefreshCw size={15} className={folder.syncing ? 'spin' : ''} />
          </button>
        </div>
      )}
    </aside>
  );
}
