import { Play, X } from 'lucide-react';

export function VideoExplainerCard({ onPlay }: { onPlay: () => void }) {
  return (
    <section className="video-card" aria-label="Chapter 1 video explainer">
      <button type="button" className="vc-poster" onClick={onPlay} aria-label="Play the Chapter 1 explainer video">
        <img src="/video/chapter1-poster.png" alt="Chapter 1 video explainer poster" />
        <span className="vc-play">
          <Play size={21} fill="currentColor" />
        </span>
        <span className="vc-duration">3:09</span>
      </button>
      <div className="vc-body">
        <div className="vc-kicker">Video explainer · Chapter 1</div>
        <div className="vc-title">Ask Which Gulf — the whole chapter in three minutes</div>
        <div className="vc-desc">
          A narrated blueprint walkthrough: the Air Canada chatbot failure, the Three Gulfs, and the
          Analyze–Measure–Improve loop.
        </div>
        <button type="button" className="btn-primary small" onClick={onPlay}>
          <Play size={14} fill="currentColor" /> Watch the explainer
        </button>
      </div>
    </section>
  );
}

export function VideoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="video-modal" onMouseDown={onClose} role="dialog" aria-label="Chapter 1 explainer video">
      <div className="video-modal-inner" onMouseDown={(e) => e.stopPropagation()}>
        <button className="lightbox-close" onClick={onClose} aria-label="Close video">
          <X size={18} />
        </button>
        <video
          src="/video/chapter1-explainer.mp4"
          poster="/video/chapter1-poster.png"
          controls
          autoPlay
          playsInline
          preload="metadata"
        />
      </div>
    </div>
  );
}
