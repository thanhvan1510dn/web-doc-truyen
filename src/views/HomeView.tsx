import { useMemo, useState } from 'react';
import { BookOpen, Search, X } from 'lucide-react';
import { Story } from '../types/story';
import { StoryCardGrid } from '../components/catalog/StoryCardGrid';

interface HomeViewProps {
  stories: Story[];
  onSelectStory: (storyId: string) => void;
  onReadDirect: (storyId: string, chapterId: string) => void;
}

const PAGE_SIZE = 24;

function searchable(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim();
}

export function HomeView({ stories, onSelectStory, onReadDirect }: HomeViewProps) {
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState('');
  const [sortBy, setSortBy] = useState<'latest' | 'title'>('latest');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const genres = useMemo(() => [...new Set(stories.flatMap((story) => story.genres))]
    .filter((name) => name && name !== 'Tất cả').sort((a, b) => a.localeCompare(b, 'vi')), [stories]);

  const results = useMemo(() => {
    const term = searchable(query);
    const matches = stories.filter((story) => (!genre || story.genres.includes(genre)) &&
      (!term || [story.title, story.author, story.hanVietTitle || '', story.description].some((value) => searchable(value).includes(term))));
    return matches.sort(sortBy === 'title'
      ? (a, b) => a.title.localeCompare(b.title, 'vi')
      : (a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [stories, query, genre, sortBy]);

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 pb-12 pt-6 sm:px-6 sm:pt-9 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-stone-200 pb-4 dark:border-slate-700/70">
        <h1 className="font-serif text-3xl font-bold tracking-tight text-zinc-900 dark:text-slate-100 sm:text-4xl">Thư viện truyện</h1>
        <span className="text-sm text-stone-600 dark:text-slate-400" aria-live="polite">{results.length} truyện</span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-3">
        <div className="relative col-span-2 min-w-0 sm:col-span-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" aria-hidden="true" />
          <input
            type="search"
            aria-label="Tìm truyện hoặc tác giả"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setVisibleCount(PAGE_SIZE); }}
            placeholder="Tìm truyện hoặc tác giả..."
            className="h-11 w-full appearance-none rounded-xl border border-stone-200 bg-white pl-10 pr-10 text-sm text-zinc-900 placeholder:text-stone-500 focus:border-stone-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" onClick={() => { setQuery(''); setVisibleCount(PAGE_SIZE); }} aria-label="Xóa tìm kiếm"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-stone-600 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-slate-700">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <select aria-label="Lọc theo thể loại" value={genre}
          onChange={(event) => { setGenre(event.target.value); setVisibleCount(PAGE_SIZE); }}
          className="h-11 min-w-0 rounded-xl border border-stone-200 bg-white px-3 text-sm text-zinc-800 focus:border-stone-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
          <option value="">Mọi thể loại</option>
          {genres.map((name) => <option value={name} key={name}>{name}</option>)}
        </select>
        <select aria-label="Sắp xếp truyện" value={sortBy}
          onChange={(event) => { setSortBy(event.target.value === 'title' ? 'title' : 'latest'); setVisibleCount(PAGE_SIZE); }}
          className="h-11 min-w-0 rounded-xl border border-stone-200 bg-white px-3 text-sm text-zinc-800 focus:border-stone-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
          <option value="latest">Mới cập nhật</option>
          <option value="title">Tên A–Z</option>
        </select>
      </div>

      {results.length > 0 ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5">
            {results.slice(0, visibleCount).map((story) => (
              <StoryCardGrid key={story.id} story={story} onSelectStory={onSelectStory} onReadDirect={onReadDirect} />
            ))}
          </div>
          {visibleCount < results.length && (
            <div className="flex justify-center pt-2">
              <button type="button" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                className="rounded-xl border border-stone-300 bg-white px-5 py-2.5 text-sm font-medium text-zinc-900 hover:bg-stone-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700">
                Xem thêm truyện
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="rounded-2xl border border-stone-200 bg-white py-12 text-center text-stone-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300">
          <BookOpen className="mx-auto mb-3 h-7 w-7 opacity-60" aria-hidden="true" />
          <p className="text-sm">{stories.length ? 'Không tìm thấy truyện phù hợp.' : 'Thư viện chưa có truyện.'}</p>
        </div>
      )}
    </main>
  );
}
