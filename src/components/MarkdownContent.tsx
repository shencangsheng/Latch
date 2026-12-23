import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";

interface MarkdownContentProps {
  content: string;
  variant?: "default" | "compact";
}

function CodeBlock({
  language,
  code,
}: {
  language: string | null;
  code: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="my-3 rounded-lg border border-[#e5e7eb] bg-[#f8f9fa] overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-1.5 border-b border-[#e5e7eb] bg-[#f3f4f6]/70 text-xs text-[#6b7280]">
        <span className="font-mono">{language ?? "text"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[#6b7280] hover:text-[#171717] transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#16a34a]" />
              <span className="text-[#16a34a]">已复制</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-6 text-[#1f2937] m-0">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownContent({
  content,
  variant = "default",
}: MarkdownContentProps) {
  const isCompact = variant === "compact";

  return (
    <div
      className={
        isCompact
          ? "text-[13.5px] text-[#4b5563] leading-6 break-words"
          : "text-[15px] text-[#171717] leading-7 break-words"
      }
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p({ children }) {
            return (
              <p className={isCompact ? "my-1.5 first:mt-0 last:mb-0" : "my-2.5 first:mt-0 last:mb-0"}>
                {children}
              </p>
            );
          },
          h1({ children }) {
            return (
              <h1
                className={
                  isCompact
                    ? "text-[14px] font-semibold text-[#374151] mt-2.5 mb-1 first:mt-0"
                    : "text-[18px] font-semibold text-[#111827] mt-5 mb-2 first:mt-0"
                }
              >
                {children}
              </h1>
            );
          },
          h2({ children }) {
            return (
              <h2
                className={
                  isCompact
                    ? "text-[13.5px] font-semibold text-[#374151] mt-2 mb-1 first:mt-0"
                    : "text-[16.5px] font-semibold text-[#111827] mt-4 mb-2 first:mt-0"
                }
              >
                {children}
              </h2>
            );
          },
          h3({ children }) {
            return (
              <h3
                className={
                  isCompact
                    ? "text-[13.5px] font-medium text-[#374151] mt-2 mb-1 first:mt-0"
                    : "text-[15.5px] font-semibold text-[#111827] mt-3.5 mb-1.5 first:mt-0"
                }
              >
                {children}
              </h3>
            );
          },
          h4({ children }) {
            return (
              <h4 className="text-[14.5px] font-semibold text-[#1f2937] mt-3 mb-1 first:mt-0">
                {children}
              </h4>
            );
          },
          ul({ children }) {
            return (
              <ul
                className={
                  isCompact
                    ? "list-disc pl-5 my-1.5 space-y-1"
                    : "list-disc pl-5 my-2.5 space-y-1.5"
                }
              >
                {children}
              </ul>
            );
          },
          ol({ children }) {
            return (
              <ol
                className={
                  isCompact
                    ? "list-decimal pl-5 my-1.5 space-y-1"
                    : "list-decimal pl-5 my-2.5 space-y-1.5"
                }
              >
                {children}
              </ol>
            );
          },
          li({ children }) {
            return <li className="pl-0.5">{children}</li>;
          },
          strong({ children }) {
            return (
              <strong
                className={
                  isCompact
                    ? "font-semibold text-[#374151]"
                    : "font-semibold text-[#111827]"
                }
              >
                {children}
              </strong>
            );
          },
          blockquote({ children }) {
            return (
              <blockquote className="my-2.5 pl-3.5 border-l-2 border-[#d1d5db] text-[#4b5563]">
                {children}
              </blockquote>
            );
          },
          hr() {
            return <hr className="my-4 border-t border-[#e5e7eb]" />;
          },
          a({ href, children }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-[#2563eb] hover:underline break-all"
              >
                {children}
              </a>
            );
          },
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className, children }) {
            const match = /language-([^\s]+)/.exec(className ?? "");
            const rawText = String(children).replace(/\n$/, "");
            const isBlock = match !== null || rawText.includes("\n");

            if (isBlock) {
              return <CodeBlock language={match?.[1] ?? null} code={rawText} />;
            }

            return (
              <code className="px-1.5 py-0.5 mx-0.5 rounded bg-[#f3f4f6] border border-[#e5e7eb]/80 text-[#111827] font-mono text-[0.87em]">
                {children}
              </code>
            );
          },
          table({ children }) {
            return (
              <div className="my-3 overflow-x-auto rounded-lg border border-[#e5e7eb]">
                <table className="w-full border-collapse text-[13.5px]">
                  {children}
                </table>
              </div>
            );
          },
          thead({ children }) {
            return <thead className="bg-[#f8f9fa]">{children}</thead>;
          },
          th({ children }) {
            return (
              <th className="px-3 py-2 text-left font-semibold text-[#374151] border-b border-[#e5e7eb]">
                {children}
              </th>
            );
          },
          td({ children }) {
            return (
              <td className="px-3 py-2 text-[#1f2937] border-b border-[#f3f4f6] align-top">
                {children}
              </td>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
