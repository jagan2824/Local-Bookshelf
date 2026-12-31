import {
  ArrowDownToLine,
  LoaderCircle,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  LocateFixed,
} from 'lucide-react';
import type { TtsController } from '../hooks/useTts';

const SPEEDS = [0.75, 1, 1.15, 1.3, 1.5, 1.75];

export function TtsPlayer({ tts }: { tts: TtsController }) {
  if (tts.status === 'idle') return null;
  const { status, units, index, voice, speed, follow, error, info } = tts;
  const unit = units[index];
  const usingSavedKokoro = unit?.kind === 'manifest' && unit.engine === 'Kokoro';
  const usingDeviceVoice = info?.live_tts === false && unit?.kind !== 'manifest';
  const voices = info?.voices || [{ id: 'ryan', name: 'Ryan', lang: 'English', desc: '' }];
  const voiceMeta = voices.find((v) => v.id === voice);
  const loadingModel = info?.state === 'loading' || info?.state === 'idle' || !info;
  const preparingLabel = loadingModel ? 'Loading Qwen3-TTS voice locally…' : 'Synthesizing this sentence with Qwen3-TTS…';
  const playing = status === 'playing';
  const pct = units.length ? ((index + 1) / units.length) * 100 : 0;
  const devLabel = info?.device === 'cuda:0' ? 'GPU' : info?.device === 'cpu' ? 'CPU' : '…';

  return (
    <div className="tts-player-wrap">
      <div className="tts-player" role="region" aria-label="Read aloud player">
        <div className="tts-progress">
          <span style={{ width: `${pct}%` }} />
        </div>
        <div className="tts-main">
          <div className="tts-controls">
            <button className="tp-btn" onClick={tts.prev} title="Previous sentence (Shift+Space)" aria-label="Previous sentence">
              <SkipBack size={17} />
            </button>
            <button
              className="tp-play"
              onClick={tts.toggle}
              title={playing ? 'Pause (P)' : 'Play / pause (P)'}
              aria-label={playing ? 'Pause' : 'Play'}
            >
              {status === 'preparing' ? (
                <LoaderCircle size={20} className="spin" />
              ) : playing ? (
                <Pause size={20} fill="currentColor" />
              ) : (
                <Play size={20} fill="currentColor" />
              )}
            </button>
            <button className="tp-btn" onClick={tts.next} title="Next sentence — pass (Space)" aria-label="Next sentence">
              <SkipForward size={17} />
            </button>
          </div>

          <div className="tts-now">
            <div className="tts-now-head">
              <span className={`tts-state-dot ${status}`} />
              {status === 'preparing' ? (
                <span className="tts-status-text">{preparingLabel}</span>
              ) : (
                <span className="tts-status-text">
                  {playing ? 'Reading aloud' : 'Paused'} · {usingSavedKokoro ? 'Saved · Kokoro' : usingDeviceVoice ? 'On-device voice' : `${voiceMeta?.name || 'Ryan'} · Qwen3-TTS`}
                  {!usingSavedKokoro && !usingDeviceVoice && <span className="tts-dev">{devLabel}</span>}
                </span>
              )}
              <span className="tts-count">
                {index + 1} / {units.length}
              </span>
            </div>
            <div className="tts-sentence" title={unit?.text || ''}>
              {error ? <span className="tts-error">{error}</span> : unit?.text || ''}
            </div>
            <div className="tts-keys" aria-hidden="true">Space next · Shift+Space previous · P play/pause · J jump to paragraph</div>
          </div>

          <div className="tts-options">
            {!usingSavedKokoro && info?.live_tts !== false && <label className="tp-select" title="Narrator voice">
              <Volume2 size={14} />
              <select value={voice} onChange={(e) => tts.setVoice(e.target.value)} aria-label="Voice">
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.lang !== 'English' ? ` · ${v.lang}` : ''}
                  </option>
                ))}
              </select>
            </label>}
            <label className="tp-select" title="Playback speed">
              <select value={speed} onChange={(e) => tts.setSpeed(Number(e.target.value))} aria-label="Speed">
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}×
                  </option>
                ))}
              </select>
            </label>
            <button
              className="tp-btn small"
              onClick={tts.jumpToCurrent}
              title="Jump to the paragraph being read (J)"
              aria-label="Jump to current paragraph"
            >
              <LocateFixed size={16} />
            </button>
            <button
              className={`tp-btn small ${follow ? 'on' : ''}`}
              onClick={() => tts.setFollow(!follow)}
              title={follow ? 'Auto-scroll is on — following current sentence' : 'Auto-scroll is off'}
              aria-label="Toggle auto-scroll"
            >
              <ArrowDownToLine size={16} />
            </button>
            <button className="tp-btn small" onClick={tts.stop} title="Stop reading" aria-label="Stop reading">
              <Square size={14} fill="currentColor" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
