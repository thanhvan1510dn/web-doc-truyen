import React, { useId, useRef, useState } from 'react';
import { Story } from '../types/story';
import { StoryHeader } from '../components/story-detail/StoryHeader';
import { StorySynopsis } from '../components/story-detail/StorySynopsis';
import { ReadingGate } from '../components/reader/ReadingGate';
import { VolumeList } from '../components/story-detail/VolumeList';

const STORY_DETAIL_TABS = [
  { id: 'synopsis', label: 'Văn án' },
  { id: 'chapters', label: 'Mục lục' },
] as const;

type StoryDetailTab = (typeof STORY_DETAIL_TABS)[number]['id'];

interface StoryDetailViewProps {
  story: Story;
  onBack: () => void;
  onReadChapter: (chapterId: string) => void;
}

export const StoryDetailView: React.FC<StoryDetailViewProps> = ({
  story,
  onBack,
  onReadChapter,
}) => {
  const tabGroupId = useId();
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const [activeTab, setActiveTab] = useState<StoryDetailTab>('chapters');

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = STORY_DETAIL_TABS.length;
    let nextIndex: number;

    switch (event.key) {
      case 'ArrowLeft': nextIndex = (index + count - 1) % count; break;
      case 'ArrowRight': nextIndex = (index + 1) % count; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = count - 1; break;
      default: return;
    }

    event.preventDefault();
    setActiveTab(STORY_DETAIL_TABS[nextIndex].id);
    tabButtons.current[nextIndex]?.focus();
  };

  return (
    <div className="max-w-5xl lg:max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
      <StoryHeader
        story={story}
        onBack={onBack}
        onStartReading={onReadChapter}
      />

      <div className="rounded-3xl border border-gray-200/80 bg-white shadow-sm transition-colors dark:border-slate-800 dark:bg-slate-800/90">
        <div
          role="tablist"
          aria-label="Nội dung truyện"
          className="flex gap-2 border-b border-gray-100 px-4 pt-1 dark:border-slate-700/60 sm:px-6"
        >
          {STORY_DETAIL_TABS.map((tab, index) => (
            <button
              key={tab.id}
              ref={(element) => { tabButtons.current[index] = element; }}
              type="button"
              role="tab"
              id={`${tabGroupId}-${tab.id}-tab`}
              aria-selected={activeTab === tab.id}
              aria-controls={`${tabGroupId}-${tab.id}-panel`}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={`-mb-px border-b-2 px-4 py-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-400 ${
                activeTab === tab.id
                  ? 'border-zinc-900 text-zinc-900 dark:border-zinc-100 dark:text-zinc-100'
                  : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-slate-400 dark:hover:text-zinc-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <section
          role="tabpanel"
          id={`${tabGroupId}-synopsis-panel`}
          aria-labelledby={`${tabGroupId}-synopsis-tab`}
          tabIndex={0}
          hidden={activeTab !== 'synopsis'}
          className="p-4 sm:p-6"
        >
          <StorySynopsis story={story} />
        </section>
        <section
          role="tabpanel"
          id={`${tabGroupId}-chapters-panel`}
          aria-labelledby={`${tabGroupId}-chapters-tab`}
          hidden={activeTab !== 'chapters'}
          className="p-4 sm:p-6"
        >
          <ReadingGate storyLock={story.readingLock} changing={!!story.readingChange}>
            <VolumeList volumes={story.volumes} onSelectChapter={onReadChapter} />
          </ReadingGate>
        </section>
      </div>
    </div>
  );
};
