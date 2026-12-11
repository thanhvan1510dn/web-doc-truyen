import React from "react";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { Story } from "../../types/story";

function renderLinkedText(text: string) {
  if (!text) return null;
  // Match [link text](url) or standalone https?://...
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s]+)/g;
  const elements: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      elements.push(text.substring(lastIndex, match.index));
    }

    if (match[1] && match[2]) {
      const linkText = match[1];
      const linkUrl = match[2];
      elements.push(
        <a
          key={match.index}
          href={linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mx-0.5 inline-flex max-w-full items-center gap-0.5 font-semibold text-zinc-900 underline hover:opacity-75 dark:text-zinc-100"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="min-w-0 break-words">{linkText}</span>
          <ExternalLink className="h-3 w-3 shrink-0" />
        </a>
      );
    } else if (match[3]) {
      const plainUrl = match[3];
      elements.push(
        <a
          key={match.index}
          href={plainUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mx-0.5 inline-flex max-w-full items-center gap-0.5 font-medium text-zinc-900 underline hover:opacity-75 dark:text-zinc-100"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="min-w-0 break-all">{plainUrl}</span>
          <ExternalLink className="w-3 h-3 inline flex-shrink-0" />
        </a>
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    elements.push(text.substring(lastIndex));
  }

  return elements;
}

export function StorySynopsis({ story }: { story: Pick<Story, "description" | "warning"> }) {
  return (
    <div className="space-y-5">
      {story.description ? (
        <div className="break-words whitespace-pre-wrap font-serif text-sm leading-relaxed text-gray-700 dark:text-slate-300 sm:text-base">
          {renderLinkedText(story.description)}
        </div>
      ) : (
        <p className="text-sm text-gray-500 dark:text-slate-400">Chưa có văn án.</p>
      )}

      {story.warning && (
        <div className="p-4 rounded-2xl bg-stone-100 dark:bg-stone-900/60 border border-stone-200 dark:border-stone-800 text-xs sm:text-sm text-stone-800 dark:text-stone-200 space-y-1.5">
          <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-xs text-stone-900 dark:text-stone-100">
            <AlertTriangle className="w-4 h-4 text-stone-700 dark:text-stone-300" />
            <span>Lưu ý / Cảnh báo độc giả</span>
          </div>
          <div className="leading-relaxed">
            {renderLinkedText(story.warning)}
          </div>
        </div>
      )}
    </div>
  );
}
