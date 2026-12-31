import { X } from 'lucide-react';

const SHORTCUTS: [string, string][] = [
  ['Space', 'Pass to the next sentence while reading aloud'],
  ['Shift + Space', 'Go back to the previous sentence'],
  ['P', 'Start reading aloud, or toggle play / pause'],
  ['J', 'Jump to the paragraph currently being read'],
  ['Ctrl / ⌘ + K', 'Search in the current chapter'],
  ['?', 'Open or close this shortcut guide'],
  ['Esc', 'Close dialogs, search, or settings panels'],
];

export function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="shortcuts-scrim" onMouseDown={onClose}>
      <section
        className="shortcuts-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="shortcuts-head">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close shortcuts" title="Close (Esc)">
            <X size={17} />
          </button>
        </div>
        <dl className="shortcuts-list">
          {SHORTCUTS.map(([keys, description]) => (
            <div key={keys}>
              <dt>{keys.split(' + ').map((part, index) => (
                <span key={part}>{index > 0 && <i aria-hidden="true">+</i>}<kbd>{part}</kbd></span>
              ))}</dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
        <p className="shortcuts-note">
          Read-aloud shortcuts work while the floating player is open. Press <kbd>P</kbd> to start listening from the paragraph you are viewing.
        </p>
      </section>
    </div>
  );
}
