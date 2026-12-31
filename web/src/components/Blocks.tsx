import React, { useState } from 'react';
import { Check, Copy, Info, Lightbulb, Sparkles, TriangleAlert, ZoomIn } from 'lucide-react';
import type { Block } from '../types';

function detectLang(text: string): string {
  const t = text.trim();
  if (/^(from\s+\S+\s+import|import\s+\S|def\s+\w+\(|class\s+\w+|#!\/)/m.test(t)) return 'Python';
  if (/^[\[{]/.test(t) && /[\]}]$/.test(t)) return 'JSON';
  if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE TABLE)\b/i.test(t)) return 'SQL';
  if (/^(\$ |npm |pip |uv |git |curl |python)/m.test(t)) return 'Shell';
  return 'Prompt';
}

export function CodeBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        /* noop */
      }
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  const lang = detectLang(text);
  return (
    <div className={`codeblock lang-${lang.toLowerCase()}`}>
      <div className="code-head">
        <span className="code-lang">
          <span className="code-dot" />
          {lang}
        </span>
        <button type="button" className="code-copy" onClick={copy} aria-label="Copy code">
          {copied ? <Check size={13} /> : <Copy size={13} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  );
}

function Admonition({ block, onZoom }: { block: Block; onZoom: ZoomFn }) {
  const kind = (block.kind || 'NOTE').toLowerCase();
  const Icon = kind === 'tip' ? Lightbulb : kind === 'warning' || kind === 'caution' ? TriangleAlert : Info;
  const label = kind === 'tip' ? 'Tip' : kind === 'warning' || kind === 'caution' ? 'Warning' : kind === 'important' ? 'Important' : 'Note';
  return (
    <aside className={`callout admon-${kind} ${block.title_html ? 'has-title' : ''}`}>
      <div className="callout-head">
        <span className="callout-ico">
          <Icon size={15} strokeWidth={2.2} />
        </span>
        {block.title_html ? (
          <div className="callout-title" dangerouslySetInnerHTML={{ __html: block.title_html }} />
        ) : (
          <span className="callout-label">{label}</span>
        )}
      </div>
      <div className="callout-body">
        {(block.blocks || []).map((b) => (
          <BlockView key={b.id} block={b} onZoom={onZoom} nested />
        ))}
      </div>
    </aside>
  );
}

type ZoomFn = (img: { src: string; caption: string }) => void;

function DataTable({ block, caption }: { block: Block; caption: string }) {
  const rows = block.rows || [];
  if (!rows.length) return null;
  const first = rows[0];
  const hasHead = first.length > 0 && first.every((c) => c.th || c.empty);
  const headRows = hasHead ? [first] : [];
  const bodyRows = hasHead ? rows.slice(1) : rows;
  const colCount = Math.max(...rows.map((r) => r.length));
  return (
    <div className="table-card">
      {caption && <div className="table-caption" dangerouslySetInnerHTML={{ __html: block.caption_html || caption }} />}
      <div className="table-scroll">
        <table>
          {headRows.length > 0 && (
            <thead>
              {headRows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) =>
                    c.empty ? null : <th key={ci} dangerouslySetInnerHTML={{ __html: c.html }} />,
                  )}
                </tr>
              ))}
            </thead>
          )}
          <tbody>
            {bodyRows.map((r, ri) => (
              <tr key={ri}>
                {r.map((c, ci) =>
                  c.empty ? (
                    <td key={ci} />
                  ) : c.th ? (
                    <th key={ci} className="rowhead" dangerouslySetInnerHTML={{ __html: c.html }} />
                  ) : (
                    <td key={ci} dangerouslySetInnerHTML={{ __html: c.html }} />
                  ),
                )}
                {r.length < colCount &&
                  Array.from({ length: colCount - r.length }).map((_, k) => <td key={`pad-${k}`} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const BlockView = React.memo(function BlockView({
  block,
  onZoom,
  nested = false,
}: {
  block: Block;
  onZoom: ZoomFn;
  nested?: boolean;
}) {
  switch (block.t) {
    case 'h1':
      return <h1 className="prose-h1" dangerouslySetInnerHTML={{ __html: block.html || '' }} />;
    case 'h2':
      return <h2 className="sec-h2" data-heading="1" dangerouslySetInnerHTML={{ __html: block.html || '' }} />;
    case 'h3':
      return <h3 className="sec-h3" data-heading="1" dangerouslySetInnerHTML={{ __html: block.html || '' }} />;
    case 'h4':
      return <h4 className="sec-h4" data-heading="1" dangerouslySetInnerHTML={{ __html: block.html || '' }} />;
    case 'kicker':
      return <div className="kicker-line">{block.text}</div>;
    case 'part':
      return <h1 className="prose-h1" dangerouslySetInnerHTML={{ __html: block.html || '' }} />;
    case 'p':
      return (
        <p
          className={block.cls === 'lead' ? 'lead' : undefined}
          dangerouslySetInnerHTML={{ __html: block.html || '' }}
        />
      );
    case 'ul':
    case 'ol': {
      const Tag = block.t === 'ul' ? 'ul' : 'ol';
      return (
        <Tag className="book-list">
          {(block.items || []).map((it: string, i: number) => (
            <li key={i} dangerouslySetInnerHTML={{ __html: it }} />
          ))}
        </Tag>
      );
    }
    case 'dl':
      return (
        <dl className="deflist">
          {(block.items || []).map((it: any, i: number) => (
            <div className="dl-item" key={i}>
              <dt dangerouslySetInnerHTML={{ __html: it.dt_html }} />
              <dd>
                {(it.dd || []).map((d: Block) => (
                  <BlockView key={d.id} block={d} onZoom={onZoom} nested />
                ))}
              </dd>
            </div>
          ))}
        </dl>
      );
    case 'admonition':
      return <Admonition block={block} onZoom={onZoom} />;
    case 'example':
      return (
        <div className="example-tag tts-skip">
          <Sparkles size={13} />
          <span dangerouslySetInnerHTML={{ __html: block.html || block.text || '' }} />
        </div>
      );
    case 'code':
      return <CodeBlock text={block.text || ''} />;
    case 'math':
      return (
        <div className="equation">
          <img src={'/' + (block.src || '')} width={block.w} height={block.h} alt="Mathematical equation" loading="lazy" />
        </div>
      );
    case 'figure':
      return (
        <figure className="figure-card">
          {block.src && (
            <button
              type="button"
              className="figure-btn"
              onClick={() =>
                onZoom({ src: '/' + block.src, caption: block.caption || '' })
              }
              aria-label="Enlarge figure"
            >
              <img src={'/' + block.src} width={block.w} height={block.h} alt={block.caption || 'Figure'} loading="lazy" />
              <span className="figure-zoom">
                <ZoomIn size={15} />
              </span>
            </button>
          )}
          <figcaption dangerouslySetInnerHTML={{ __html: block.caption_html || block.caption || '' }} />
        </figure>
      );
    case 'table':
      return <DataTable block={block} caption={block.caption || ''} />;
    case 'blockquote':
      return <blockquote className="pullquote" dangerouslySetInnerHTML={{ __html: block.html || '' }} />;
    case 'footnotes':
      return (
        <section className="footnotes">
          <div className="fn-head">
            <span>Notes</span>
          </div>
          <ol className="fn-list">
            {(block.items || []).map((it: any, i: number) => (
              <li key={i} value={it.n ? Number(it.n) : undefined}>
                <span dangerouslySetInnerHTML={{ __html: it.html || it.text || '' }} />
              </li>
            ))}
          </ol>
        </section>
      );
    default:
      return null;
  }
});
