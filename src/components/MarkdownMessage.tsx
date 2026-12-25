import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownMessageProps {
  text: string;
}

function renderInline(line: string, keyPrefix: string) {
  const tokens: Array<{ type: 'text' | 'bold' | 'italic' | 'code'; value: string }> = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: line.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ type: 'italic', value: raw.slice(1, -1) });
    } else {
      tokens.push({ type: 'text', value: raw });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ type: 'text', value: line.slice(lastIndex) });
  }

  return tokens.map((tok, i) => {
    const key = `${keyPrefix}-${i}`;
    if (tok.type === 'code') {
      return (
        <code
          key={key}
          className="font-mono-tabular rounded bg-slate-200/75 px-1.5 py-0.5 text-[13px] text-slate-900 dark:bg-white/10 dark:text-slate-100"
        >
          {tok.value}
        </code>
      );
    }
    if (tok.type === 'bold') {
      return (
        <strong key={key} className="font-semibold text-slate-950 dark:text-white">
          {tok.value}
        </strong>
      );
    }
    if (tok.type === 'italic') {
      return <em key={key}>{tok.value}</em>;
    }
    return <span key={key}>{tok.value}</span>;
  });
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-950 text-slate-100 dark:border-white/10 dark:bg-[#0D1014]">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-xs text-slate-400">
        <span className="font-mono-tabular">{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded px-2 py-1 text-xs text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="font-mono-tabular overflow-x-auto p-3.5 text-[13px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownMessage({ text }: MarkdownMessageProps) {
  const blocks: Array<
    | { type: 'code'; lang: string; content: string }
    | { type: 'text'; content: string }
  > = [];

  const fenceRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      blocks.push({ type: 'text', content: text.slice(lastIndex, match.index) });
    }
    blocks.push({ type: 'code', lang: match[1] || '', content: match[2].replace(/\n$/, '') });
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    blocks.push({ type: 'text', content: text.slice(lastIndex) });
  }

  return (
    <div className="space-y-2.5 text-[15px] leading-[1.68] text-slate-800 dark:text-slate-200">
      {blocks.map((block, bIdx) => {
        if (block.type === 'code') {
          return <CodeBlock key={bIdx} code={block.content} lang={block.lang} />;
        }

        const lines = block.content.split('\n');
        const elements: React.ReactNode[] = [];
        let listItems: string[] = [];
        let orderedItems: string[] = [];

        const flushLists = (key: string) => {
          if (listItems.length > 0) {
            elements.push(
              <ul key={`ul-${key}`} className="my-2 list-disc space-y-1.5 pl-5">
                {listItems.map((item, idx) => (
                  <li key={idx}>{renderInline(item, `ul-${key}-${idx}`)}</li>
                ))}
              </ul>
            );
            listItems = [];
          }
          if (orderedItems.length > 0) {
            elements.push(
              <ol key={`ol-${key}`} className="my-2 list-decimal space-y-1.5 pl-5">
                {orderedItems.map((item, idx) => (
                  <li key={idx}>{renderInline(item, `ol-${key}-${idx}`)}</li>
                ))}
              </ol>
            );
            orderedItems = [];
          }
        };

        lines.forEach((rawLine, lIdx) => {
          const line = rawLine.trim();
          const key = `${bIdx}-${lIdx}`;

          if (!line) {
            flushLists(key);
            return;
          }

          if (/^[-*•]\s+/.test(line)) {
            if (orderedItems.length > 0) flushLists(key);
            listItems.push(line.replace(/^[-*•]\s+/, ''));
            return;
          }

          if (/^\d+\.\s+/.test(line)) {
            if (listItems.length > 0) flushLists(key);
            orderedItems.push(line.replace(/^\d+\.\s+/, ''));
            return;
          }

          flushLists(key);

          if (line.startsWith('### ')) {
            elements.push(
              <h4 key={key} className="pt-2 text-base font-semibold text-slate-950 dark:text-white">
                {renderInline(line.slice(4), key)}
              </h4>
            );
          } else if (line.startsWith('## ')) {
            elements.push(
              <h3 key={key} className="pt-2 text-lg font-semibold text-slate-950 dark:text-white">
                {renderInline(line.slice(3), key)}
              </h3>
            );
          } else if (line.startsWith('# ')) {
            elements.push(
              <h2 key={key} className="pt-2 text-xl font-bold text-slate-950 dark:text-white">
                {renderInline(line.slice(2), key)}
              </h2>
            );
          } else {
            elements.push(<p key={key}>{renderInline(line, key)}</p>);
          }
        });

        flushLists(`${bIdx}-end`);
        return <div key={bIdx} className="space-y-2">{elements}</div>;
      })}
    </div>
  );
}
