import React, { useState } from 'react';
import { Copy, Check } from 'lucide-react';

function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-slate-800 bg-slate-950/90">
      <div className="flex items-center justify-between px-3.5 py-1.5 bg-slate-900/90 border-b border-slate-800 text-[11px] text-slate-400">
        <span className="font-mono uppercase tracking-wider">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 text-slate-400 hover:text-indigo-300 transition-colors"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Disalin' : 'Salin'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-xs leading-relaxed font-mono text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text) {
  if (!text) return null;
  // Split inline code first so markdown chars inside `...` are preserved literally
  const parts = String(text).split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-800/90 text-indigo-300 border border-slate-700/70 font-mono text-[0.85em]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    // Parse links, bold (**x**), italic (*x* or _x_)
    const tokens = [];
    const regex = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|(?<!\*)\*([^*\n]+)\*(?!\*)|_([^_\n]+)_)/g;
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(part)) !== null) {
      if (match.index > lastIndex) {
        tokens.push(part.slice(lastIndex, match.index));
      }
      if (match[2] && match[3]) {
        tokens.push(
          <a
            key={`${idx}_${match.index}`}
            href={match[3]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-400 hover:text-indigo-300 underline underline-offset-2"
          >
            {match[2]}
          </a>
        );
      } else if (match[4]) {
        tokens.push(
          <strong key={`${idx}_${match.index}`} className="font-semibold text-white">
            {match[4]}
          </strong>
        );
      } else if (match[5] || match[6]) {
        tokens.push(
          <em key={`${idx}_${match.index}`} className="italic text-slate-200">
            {match[5] || match[6]}
          </em>
        );
      }
      lastIndex = regex.lastIndex;
    }

    if (lastIndex < part.length) {
      tokens.push(part.slice(lastIndex));
    }

    return <React.Fragment key={idx}>{tokens}</React.Fragment>;
  });
}

export default function MarkdownRenderer({ content }) {
  if (!content) return null;

  // Split by fenced code blocks ```lang ... ```
  const segments = String(content).split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-200 break-words">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const language = firstNewline !== -1 ? inner.slice(0, firstNewline).trim() : '';
          const code = firstNewline !== -1 ? inner.slice(firstNewline + 1) : inner;
          return <CodeBlock key={sIdx} language={language} code={code.replace(/\n$/, '')} />;
        }

        const lines = seg.split('\n');
        const blocks = [];
        let listBuffer = null;

        const flushList = (keyPrefix) => {
          if (!listBuffer) return;
          const Tag = listBuffer.ordered ? 'ol' : 'ul';
          blocks.push(
            <Tag
              key={`${keyPrefix}_list_${blocks.length}`}
              className={`my-1.5 pl-5 space-y-1 ${listBuffer.ordered ? 'list-decimal' : 'list-disc'} marker:text-indigo-400`}
            >
              {listBuffer.items.map((item, i) => (
                <li key={i} className="text-slate-200">
                  {renderInline(item)}
                </li>
              ))}
            </Tag>
          );
          listBuffer = null;
        };

        lines.forEach((rawLine, lIdx) => {
          const line = rawLine.trimEnd();
          const trimmed = line.trim();

          if (!trimmed) {
            flushList(`${sIdx}_${lIdx}`);
            return;
          }

          const ulMatch = trimmed.match(/^[-*•]\s+(.*)$/);
          const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);

          if (ulMatch) {
            if (!listBuffer || listBuffer.ordered) {
              flushList(`${sIdx}_${lIdx}`);
              listBuffer = { ordered: false, items: [] };
            }
            listBuffer.items.push(ulMatch[1]);
            return;
          }

          if (olMatch) {
            if (!listBuffer || !listBuffer.ordered) {
              flushList(`${sIdx}_${lIdx}`);
              listBuffer = { ordered: true, items: [] };
            }
            listBuffer.items.push(olMatch[1]);
            return;
          }

          flushList(`${sIdx}_${lIdx}`);

          if (trimmed.startsWith('### ')) {
            blocks.push(
              <h4 key={`${sIdx}_${lIdx}`} className="text-sm font-bold text-white pt-1">
                {renderInline(trimmed.slice(4))}
              </h4>
            );
          } else if (trimmed.startsWith('## ')) {
            blocks.push(
              <h3 key={`${sIdx}_${lIdx}`} className="text-base font-bold text-white pt-1.5">
                {renderInline(trimmed.slice(3))}
              </h3>
            );
          } else if (trimmed.startsWith('# ')) {
            blocks.push(
              <h2 key={`${sIdx}_${lIdx}`} className="text-lg font-bold text-white pt-2">
                {renderInline(trimmed.slice(2))}
              </h2>
            );
          } else if (trimmed.startsWith('> ')) {
            blocks.push(
              <blockquote
                key={`${sIdx}_${lIdx}`}
                className="border-l-2 border-indigo-500/70 pl-3 py-0.5 text-slate-300 italic bg-indigo-500/5 rounded-r-lg"
              >
                {renderInline(trimmed.slice(2))}
              </blockquote>
            );
          } else if (/^---+$/.test(trimmed)) {
            blocks.push(<hr key={`${sIdx}_${lIdx}`} className="border-slate-800 my-2" />);
          } else {
            blocks.push(
              <p key={`${sIdx}_${lIdx}`} className="leading-relaxed">
                {renderInline(trimmed)}
              </p>
            );
          }
        });

        flushList(`${sIdx}_end`);
        return <React.Fragment key={sIdx}>{blocks}</React.Fragment>;
      })}
    </div>
  );
}
