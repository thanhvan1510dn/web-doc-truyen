import React from "react";
import { Play, Clock, ArrowLeft, ExternalLink } from "lucide-react";
import { Story } from "../../types/story";

interface StoryHeaderProps {
  story: Story;
  onBack: () => void;
  onStartReading: (chapterId: string) => void;
}

export const StoryHeader: React.FC<StoryHeaderProps> = ({
  story,
  onBack,
  onStartReading,
}) => {
  const allActiveChapters = story.volumes.flatMap((v) => v.chapters).filter((c) => c.isActive !== false);
  const firstChapter = allActiveChapters.length > 0 ? allActiveChapters[0] : null;
  const latestChapter = allActiveChapters.length > 0 ? allActiveChapters[allActiveChapters.length - 1] : null;

  return (
    <div className="bg-white dark:bg-slate-800/90 rounded-3xl p-4 sm:p-6 lg:p-8 border border-gray-200/80 dark:border-slate-800 shadow-sm transition-colors space-y-4 sm:space-y-5">
      {/* Back button */}
      <button
        onClick={onBack}
        className="inline-flex items-center gap-2 text-xs sm:text-sm text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white font-semibold hover:underline"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Về danh sách truyện</span>
      </button>

      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 sm:gap-x-6 lg:gap-x-8">
        {/* Cover */}
        <div className="space-y-1.5">
          <img
            src={story.coverImage}
            alt={story.title}
            className="w-24 sm:w-36 md:w-48 lg:w-56 aspect-[5/6] object-contain rounded-2xl shadow-md bg-gray-100 dark:bg-slate-700"
          />
          {story.coverCredit && (
            <p className="text-xs text-gray-500 dark:text-slate-400 text-center w-24 sm:w-36 md:w-48 lg:w-56">
              Bìa: {story.coverCredit}
            </p>
          )}
        </div>

        <div className="contents md:block md:min-w-0 md:space-y-4">
          <div className="min-w-0 space-y-2.5 sm:space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-xl sm:text-3xl lg:text-4xl font-extrabold text-gray-900 dark:text-slate-100 tracking-tight leading-tight">
                {story.title}
              </h1>

              {story.hanVietTitle && (
                <p className="text-sm sm:text-base text-gray-500 dark:text-slate-400">
                  <strong>Tên Hán Việt:</strong> <span className="italic">{story.hanVietTitle}</span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-1.5 sm:gap-y-2 text-xs sm:text-sm text-gray-600 dark:text-slate-300">
              <p>
                <strong>Tác giả:</strong> <span className="text-gray-900 dark:text-slate-100 font-semibold">{story.author}</span>
              </p>
              {story.originalStatus && (
                <p>
                  <strong>Tình trạng bản gốc:</strong> <span className="text-gray-800 dark:text-slate-200">{story.originalStatus}</span>
                </p>
              )}
              {story.editStatus && (
                <p>
                  <strong>Tình trạng bản edit:</strong> <span className="text-gray-800 dark:text-slate-200">{story.editStatus}</span>
                </p>
              )}
              {story.editor && (
                <p className="col-span-full">
                  <strong>Edit:</strong> <span className="text-gray-800 dark:text-slate-200">{story.editor}</span>
                </p>
              )}
              {story.editorBeta && (
                <p className="col-span-full">
                  <strong>Editor + Beta:</strong> <span className="text-gray-800 dark:text-slate-200">{story.editorBeta}</span>
                </p>
              )}
              {story.convertSource && (
                <p className="col-span-full">
                  <strong>Nguồn convert:</strong> <span className="text-gray-800 dark:text-slate-200">{story.convertSource}</span>{" "}
                  {story.convertLink && (
                    <a
                      href={story.convertLink}
                      target="_blank"
                      rel="noreferrer"
                      className="text-zinc-900 dark:text-zinc-100 underline inline-flex items-center gap-0.5 ml-1 font-medium hover:opacity-80"
                    >
                      <span>Link bản convert</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </p>
              )}
            </div>
          </div>

          {story.genres.length > 0 && (
            <div className="col-span-2 flex flex-wrap gap-2">
              {story.genres.map((g) => (
                <span
                  key={g}
                  className="px-3 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-xs font-semibold"
                >
                  {g}
                </span>
              ))}
            </div>
          )}

          {firstChapter && latestChapter && (
            <div className="col-span-2 flex flex-wrap items-center gap-2 sm:gap-2.5">
              <button
                type="button"
                onClick={() => onStartReading(firstChapter.id)}
                className="flex items-center gap-2 px-3 py-2.5 sm:px-6 sm:py-3 rounded-xl bg-zinc-900 hover:bg-black text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-900 font-bold text-sm shadow-md hover:shadow-lg transition-all active:scale-98"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Đọc từ đầu</span>
              </button>

              <button
                type="button"
                onClick={() => onStartReading(latestChapter.id)}
                className="flex items-center gap-2 px-3 py-2.5 sm:px-5 sm:py-3 rounded-xl border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-semibold text-sm transition-colors"
              >
                <Clock className="w-4 h-4 opacity-70" />
                <span>Chương mới nhất</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
