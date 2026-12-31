import type { Settings } from '../types';

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
}

const THEMES: { id: Settings['theme']; label: string; bg: string; fg: string }[] = [
  { id: 'light', label: 'Light', bg: '#f5f6f1', fg: '#345143' },
  { id: 'dark', label: 'Dark', bg: '#171e1a', fg: '#b5d7b9' },
  { id: 'sepia', label: 'Sepia', bg: '#efe6d3', fg: '#6b4a2b' },
  { id: 'midnight', label: 'Midnight', bg: '#0d111b', fg: '#7aa2f7' },
  { id: 'ocean', label: 'Ocean', bg: '#0a2027', fg: '#5fd3c4' },
  { id: 'forest', label: 'Forest', bg: '#171c14', fg: '#c9a66b' },
  { id: 'rose', label: 'Rose', bg: '#fbf2f4', fg: '#b5476b' },
  { id: 'contrast', label: 'Contrast', bg: '#000000', fg: '#ffd400' },
];

export function SettingsPanel({ settings, onChange, onClose }: Props) {
  return (
    <div className="settings-panel" role="dialog" aria-label="Reading settings">
      <div className="sp-head">
        <span>Reading experience</span>
        <button className="sp-done" onClick={onClose}>
          Done
        </button>
      </div>

      <div className="sp-group">
        <div className="sp-label">Theme</div>
        <div className="theme-row">
          {THEMES.map((t) => (
            <button
              key={t.id}
              className={`theme-swatch ${settings.theme === t.id ? 'active' : ''}`}
              onClick={() => onChange({ theme: t.id })}
            >
              <span className="sw-dot" style={{ background: `linear-gradient(135deg, ${t.bg} 55%, ${t.fg} 55%)` }} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="sp-group">
        <div className="sp-label">Typeface</div>
        <div className="seg">
          <button className={settings.font === 'serif' ? 'on' : ''} onClick={() => onChange({ font: 'serif' })}>
            <span className="seg-serif">Serif</span>
            <small>Newsreader</small>
          </button>
          <button className={settings.font === 'sans' ? 'on' : ''} onClick={() => onChange({ font: 'sans' })}>
            <span className="seg-sans">Sans</span>
            <small>Inter</small>
          </button>
        </div>
      </div>

      <div className="sp-group">
        <div className="sp-label">
          <span>Text size</span>
          <span className="sp-val">{settings.fontSize.toFixed(0)} px</span>
        </div>
        <input
          type="range"
          min={16}
          max={25}
          step={0.5}
          value={settings.fontSize}
          onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
        />
      </div>

      <div className="sp-group">
        <div className="sp-label">
          <span>Line height</span>
          <span className="sp-val">{settings.lineHeight.toFixed(2)}</span>
        </div>
        <input
          type="range"
          min={1.5}
          max={2.15}
          step={0.05}
          value={settings.lineHeight}
          onChange={(e) => onChange({ lineHeight: Number(e.target.value) })}
        />
      </div>

      <div className="sp-group">
        <div className="sp-label">
          <span>Page width</span>
          <span className="sp-val">{settings.width} px</span>
        </div>
        <input
          type="range"
          min={580}
          max={860}
          step={20}
          value={settings.width}
          onChange={(e) => onChange({ width: Number(e.target.value) })}
        />
      </div>

      <div className="sp-group sp-toggle-row">
        <div>
          <div className="sp-label" style={{ marginBottom: 2 }}>
            Follow narration
          </div>
          <div className="sp-help">Auto-scroll to the sentence being read aloud</div>
        </div>
        <button
          className={`switch ${settings.followTts ? 'on' : ''}`}
          onClick={() => onChange({ followTts: !settings.followTts })}
          aria-label="Toggle follow narration"
        >
          <span />
        </button>
      </div>

      <div className="sp-foot"><a href="/settings">Open all settings</a></div>
    </div>
  );
}
