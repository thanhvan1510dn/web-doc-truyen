import { useId, type MouseEvent } from 'react';
import { ArrowUpRight, BookOpen, Bookmark, LockKeyhole } from 'lucide-react';
import { Story } from '../../types/story';

interface StoryCardGridProps {
  story: Story;
  onSelectStory: (storyId: string) => void;
  onReadDirect?: (storyId: string, chapterId: string) => void;
  isBookmarked?: boolean;
  onToggleBookmark?: (storyId: string, event: MouseEvent<HTMLButtonElement>) => void;
}

const chapterNumber = new Intl.NumberFormat('vi-VN');

export function StoryCardGrid({ story, onSelectStory, onReadDirect, isBookmarked, onToggleBookmark }: StoryCardGridProps) {
  const lockDescriptionId = useId();
  const chapters = story.volumes.flatMap((volume) => volume.chapters).filter((chapter) => chapter.isActive !== false);
  const first = chapters[0];

  return (
    <article className="group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm transition-shadow hover:shadow-md dark:border-slate-700/70 dark:bg-slate-800">
      <button
        type="button"
        aria-label={`Xem mục lục ${story.title}`}
        aria-describedby={story.readingLock ? lockDescriptionId : undefined}
        onClick={() => onSelectStory(story.id)}
        className="flex w-full flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-600"
      >
        <div className="relative aspect-[9/10] w-full overflow-hidden bg-stone-100 dark:bg-slate-700">
          <img
            src={story.coverImage}
            alt=""
            className="absolute inset-0 h-full w-full object-contain"
            loading="lazy"
          />
          {story.readingLock && (
            <span className="pointer-events-none absolute inset-0 grid place-items-center bg-black/40 text-white">
              <LockKeyhole aria-hidden="true" className="h-auto w-[28%] max-w-20 drop-shadow-md" strokeWidth={1.75} />
              <span id={lockDescriptionId} className="sr-only">Truyện có mật khẩu</span>
            </span>
          )}
        </div>
        <div className="w-full space-y-1 px-3 pt-3 sm:px-4">
          <h2 className="line-clamp-2 text-sm font-bold leading-snug text-zinc-900 dark:text-slate-100 sm:text-base" title={story.title}>
            {story.title}
          </h2>
          <p className="truncate text-xs text-stone-600 dark:text-slate-400" title={story.author}>{story.author}</p>
        </div>
      </button>
      {onToggleBookmark && (
        <button type="button" onClick={(event) => onToggleBookmark(story.id, event)}
          aria-label={isBookmarked ? "Bỏ lưu truyện" : "Lưu truyện"}
          className="absolute right-2 top-2 rounded-full bg-zinc-950/80 p-2 text-white hover:bg-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
          <Bookmark className={`h-4 w-4 ${isBookmarked ? "fill-current" : ""}`} />
        </button>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-stone-100 px-3 py-2.5 text-xs dark:border-slate-700/70 sm:px-4">
        <span className="text-stone-500 dark:text-slate-400">{chapterNumber.format(chapters.length)} chương</span>
        {first && onReadDirect && (
          <button
            type="button"
            onClick={() => onReadDirect(story.id, first.id)}
            className="inline-flex items-center gap-0.5 rounded font-semibold text-zinc-800 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-600 dark:text-slate-200"
            aria-label={`Đọc từ đầu ${story.title}`}
          >
            <BookOpen className="hidden h-3.5 w-3.5 sm:block" aria-hidden="true" />
            Đọc <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>
    </article>
  );
}
