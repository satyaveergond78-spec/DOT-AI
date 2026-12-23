import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, Play, X } from "lucide-react";

interface CodeBlockProps {
  className?: string;
  children?: React.ReactNode;
}

function buildPreviewDoc(lang: string, code: string): string {
  if (lang === "svg") {
    return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#f8fafc;padding:16px;box-sizing:border-box;}svg{max-width:100%;max-height:100%;height:auto;}</style></head><body>${code}</body></html>`;
  }
  if (/<!doctype|<html/i.test(code)) {
    return code;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui,-apple-system,sans-serif;padding:16px;margin:0;color:#0f172a;background:#fff;}</style></head><body>${code}</body></html>`;
}

function CodeBlock({ className, children }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const match = /language-(\w+)/.exec(className || "");
  const lang = match ? match[1].toLowerCase() : "";
  const codeText = String(children ?? "").replace(/\n$/, "");
  const canPreview = lang === "html" || lang === "svg";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  if (!match && !codeText.includes("\n")) {
    return (
      <code className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[0.86em] text-sky-700 dark:text-sky-300">
        {children}
      </code>
    );
  }

  return (
    <>
      <div className="my-3 rounded-2xl overflow-hidden bg-slate-900 dark:bg-slate-900/95 border border-slate-800 text-slate-100">
        <div className="flex items-center justify-between px-4 py-2 bg-slate-800/80 border-b border-slate-700/60 text-xs text-slate-300 gap-2">
          <span className="font-mono truncate">{lang || "code"}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {canPreview && (
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                aria-label="Preview code live"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Preview</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg hover:bg-slate-700/80 text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              aria-label="Copy code"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-sky-300" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
        </div>
        <pre className="p-4 overflow-x-auto text-[0.84rem] leading-relaxed font-mono nova-scroll">
          <code>{codeText}</code>
        </pre>
      </div>

      {previewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Live canvas preview"
          onClick={() => setPreviewOpen(false)}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl h-[78vh] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <span className="font-display font-medium text-sm text-slate-900 dark:text-slate-100">
                Canvas Preview ({lang.toUpperCase()})
              </span>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                aria-label="Close preview"
                className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <iframe
              title="Canvas live preview"
              sandbox="allow-scripts"
              srcDoc={buildPreviewDoc(lang, codeText)}
              className="flex-1 w-full bg-white border-0"
            />
          </div>
        </div>
      )}
    </>
  );
}

export function MarkdownMessage({ content }: { content: string }) {
  return (
    <div className="nova-prose text-slate-800 dark:text-slate-100">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ className, children }) {
            return <CodeBlock className={className}>{children}</CodeBlock>;
          },
          pre({ children }) {
            return <>{children}</>;
          },
          a({ href, children }) {
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
