import { useEffect, useState } from "react";
import { doc, getDocFromServer } from "firebase/firestore";
import { ReadingGate } from "../components/reader/ReadingGate";
import { db } from "../services/firebase";
import { chapterContext, decryptChapterContent, type ReadingLock } from "../services/readingProtection";
import type { Story } from "../types/story";
import { StoryDetailView } from "./StoryDetailView";

interface Props {
  story: Story;
  onBack: () => void;
  onReadChapter: (chapterId: string) => void;
}

const DETAILS_ID = "_private_story_details_v1";
type PrivateDetails = Pick<Story, "description" | "coverImage" | "warning">;

function UnlockedStoryDetail({ story, lock, ...navigation }: Props & { lock: ReadingLock }) {
  const [details, setDetails] = useState<PrivateDetails>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    async function loadDetails() {
      const snapshot = await getDocFromServer(doc(db, "stories", story.id, "chapters", DETAILS_ID));
      const content = snapshot.data()?.content;
      if (typeof content !== "string") throw new Error("Không tìm thấy thông tin truyện.");
      const clear = await decryptChapterContent(content, chapterContext(story.id, DETAILS_ID), lock);
      const { description, coverImage, warning } = JSON.parse(clear) as Partial<PrivateDetails>;
      if (typeof description !== "string" || typeof coverImage !== "string") throw new Error("Thông tin truyện không hợp lệ.");
      if (current) setDetails({ description, coverImage, warning });
    }
    loadDetails().catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [story.id, lock, attempt]);

  if (details) return <StoryDetailView story={{ ...story, ...details }} {...navigation} />;
  return <div className="p-8 text-center">
    {failed ? <>
      <p role="alert">Không tải được thông tin truyện.</p>
      <button className="mt-3 underline" type="button" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Thử lại</button>
    </> : <p role="status">Đang tải thông tin truyện…</p>}
  </div>;
}

export function PrivateStoryDetailView({ story, onStoryUnlock, ...navigation }: Props & { onStoryUnlock?: () => void }) {
  const lock = story.readingLock;
  return (
    <ReadingGate storyLock={lock} changing={!!story.readingChange || !lock} onStoryUnlock={onStoryUnlock}>
      {lock && <UnlockedStoryDetail key={`${story.id}:${lock.id}`} story={story} {...navigation} lock={lock} />}
    </ReadingGate>
  );
}
