import React, { useState } from 'react';
import { Volume, UNGROUPED_CHAPTERS_ID } from '../../types/story';
import { Search, Plus, Minus, ArrowUpDown, X, LockKeyhole } from 'lucide-react';

interface VolumeListProps {
  volumes: Volume[];
  onSelectChapter: (chapterId: string) => void;
}

export const VolumeList: React.FC<VolumeListProps> = ({
  volumes,
  onSelectChapter,
}) => {
  const [searchChapterQuery, setSearchChapterQuery] = useState('');
  const [sortAsc, setSortAsc] = useState(true);
  const [expandedVolumeIds, setExpandedVolumeIds] = useState<Record<string, boolean>>({});

  const toggleVolume = (volumeId: string) => {
    setExpandedVolumeIds((prev) => ({
      ...prev,
      [volumeId]: !prev[volumeId],
    }));
  };

  const normalizedQuery = searchChapterQuery.toLowerCase().trim();
  const hasReadableChapters = volumes.some((volume) => volume.chapters.some((chapter) => chapter.isActive !== false));

  // Filter and sort chapters per volume
  const processedVolumes = volumes.map((volume) => {
    let filteredChapters = volume.chapters.filter((c) => c.isActive !== false);
    if (normalizedQuery !== '') {
      filteredChapters = filteredChapters.filter(
        (c) =>
          c.title.toLowerCase().includes(normalizedQuery) ||
          c.number.toString().includes(normalizedQuery)
      );
    }

    const sortedChapters = [...filteredChapters].sort((a, b) => {
      if (sortAsc) {
        return a.number !== b.number
          ? a.number - b.number
          : a.title.localeCompare(b.title, 'vi', { numeric: true, sensitivity: 'base' });
      } else {
        return b.number !== a.number
          ? b.number - a.number
          : b.title.localeCompare(a.title, 'vi', { numeric: true, sensitivity: 'base' });
      }
    });

    return {
      ...volume,
      filteredChapters: sortedChapters,
    };
  });

  const orderedVolumes = sortAsc ? processedVolumes : [...processedVolumes].reverse();

  const totalFilteredCount = processedVolumes.reduce(
    (acc, v) => acc + v.filteredChapters.length,
    0
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 border-b border-gray-100 pb-3 dark:border-slate-700/60 sm:justify-end">
        {/* Chapter Search Box */}
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchChapterQuery}
            onChange={(e) => setSearchChapterQuery(e.target.value)}
            placeholder="Tìm tên hoặc số chương..."
            aria-label="Tìm tên hoặc số chương"
            className="w-full pl-8 pr-7 py-2 text-xs sm:text-sm rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900/60 text-gray-900 dark:text-slate-100 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-zinc-400"
          />
          {searchChapterQuery && (
            <button
              type="button"
              aria-label="Xoá từ khóa tìm chương"
              onClick={() => setSearchChapterQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Sort order button (A -> Z / Z -> A) */}
        <button
          type="button"
          onClick={() => setSortAsc(!sortAsc)}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 text-xs sm:text-sm font-semibold text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors flex-shrink-0"
          title={`Sắp xếp: ${sortAsc ? 'A → Z (Tăng dần)' : 'Z → A (Giảm dần)'}`}
        >
          <ArrowUpDown className="w-3.5 h-3.5 opacity-70" />
          <span>{sortAsc ? 'A → Z' : 'Z → A'}</span>
        </button>
      </div>

      {/* Grouped by Volumes - Flat Minimalist List without Card Backgrounds or Heavy Borders */}
      <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 pt-1">
        {totalFilteredCount === 0 ? (
          <div className="py-8 text-center text-xs sm:text-sm text-zinc-400 dark:text-zinc-500">
            {hasReadableChapters
              ? "Không tìm thấy chương nào phù hợp với từ khóa"
              : "Truyện chưa có chương để đọc"}
          </div>
        ) : (
          orderedVolumes.map((volume) => {
            if (normalizedQuery && volume.filteredChapters.length === 0) {
              return null;
            }

            const isUngrouped = volume.id === UNGROUPED_CHAPTERS_ID;
            const isExpanded = isUngrouped || !!normalizedQuery || !!expandedVolumeIds[volume.id];

            return (
              <div key={volume.id} className="py-1">
                {/* Compact Volume Header (Borderless & Flat) */}
                {!isUngrouped && <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => toggleVolume(volume.id)}
                  className="group flex w-full items-center justify-between rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
                >
                  <span className="flex items-center gap-2 min-w-0 flex-1">
                    <span className="font-semibold text-xs sm:text-sm text-zinc-900 dark:text-zinc-100 group-hover:text-black dark:group-hover:text-white transition-colors truncate">
                      {volume.title || `Mục lục ${volume.number}`}
                    </span>
                    <span className="text-[11px] text-zinc-400 font-normal flex-shrink-0">
                      ({volume.filteredChapters.length})
                    </span>
                  </span>

                  <span aria-hidden="true" className="flex items-center text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 transition-colors flex-shrink-0 ml-2">
                    {isExpanded ? (
                      <Minus className="w-3.5 h-3.5" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                  </span>
                </button>}

                {/* Chapters List */}
                {isExpanded && (
                  <div className={isUngrouped ? "py-1 space-y-0.5" : "pl-3 sm:pl-4 py-1 space-y-0.5 border-l-2 border-zinc-200/70 dark:border-zinc-800 ml-3 my-1"}>
                    {volume.filteredChapters.map((chapter) => (
                      <button
                        type="button"
                        key={chapter.id}
                        onClick={() => onSelectChapter(chapter.id)}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100/80 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-100 sm:text-base"
                      >
                        <span className="min-w-0 flex-1 truncate">{chapter.title}</span>
                        {chapter.readingLock && <LockKeyhole className="ml-2 h-3.5 w-3.5 shrink-0 text-stone-500" aria-label="Có mật khẩu" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
