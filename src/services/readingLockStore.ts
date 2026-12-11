import { collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, where } from "firebase/firestore";
import { db } from "./firebase";
import type { Chapter, Story, Volume } from "../types/story";
import {
  chapterContext, contentLockId, hasReadingKey, type ReadingLock, unwrapContent, wrapContent,
} from "./readingProtection";

const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const READING_GUARD = "_reading_guard_v1";
const storyRef = (storyId: string) => doc(db, "stories", storyId);
const chapterRef = (storyId: string, chapterId: string) => doc(db, "stories", storyId, "chapters", chapterId);
export const readingGuardRef = (storyId: string) => chapterRef(storyId, READING_GUARD);

const indexedChapters = (story: Story) => (story.volumes || []).flatMap((volume) => volume.chapters || []);

function available(lock: ReadingLock | undefined) {
  if (!hasReadingKey(lock)) throw new Error("Vui lòng nhập mật khẩu hiện tại.");
}

async function replaceLayer(content: string, previous: ReadingLock | undefined, next: ReadingLock | undefined, context: string) {
  if (!content || (next && contentLockId(content) === next.id)) return content;
  const clear = previous && contentLockId(content) === previous.id
    ? await unwrapContent(content, previous, context)
    : content;
  return next ? wrapContent(clear, next, context) : clear;
}

function chapterDocument(storyId: string, chapter: Chapter, content: string) {
  return clean({ ...chapter, storyId, content, readingLock: chapter.readingLock ?? null });
}

export async function changeChapterReadingLock(
  storyId: string,
  chapterId: string,
  previousId: string | undefined,
  next: ReadingLock | undefined
): Promise<void> {
  const parent = storyRef(storyId);
  const target = chapterRef(storyId, chapterId);
  const initial = (await getDocFromServer(parent)).data() as Story | undefined;
  const initialChapter = initial && indexedChapters(initial).find((item) => item.id === chapterId);
  if (!initialChapter) throw new Error("Không tìm thấy chương.");
  const chapters = collection(db, "stories", storyId, "chapters");
  const copies = await Promise.all([
    getDocsFromServer(query(chapters, where("number", "==", initialChapter.number))),
    getDocsFromServer(query(chapters, where("readingAliasFor", "==", chapterId))),
  ]);
  const candidates = new Set(copies.flatMap((result) => result.docs.map((record) => record.id)));

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(parent);
    const story = snapshot.data() as Story | undefined;
    if (!story || story.isDeleted) throw new Error("Không tìm thấy truyện.");
    if (story.readingChange) throw new Error("Hãy hoàn tất thay đổi mật khẩu truyện trước.");
    const index = new Map(indexedChapters(story).map((item) => [item.id, item]));
    const chapter = index.get(chapterId);
    if (!chapter || chapter.number !== initialChapter.number || chapter.readingLock?.id !== previousId) {
      throw new Error("Thông tin khóa đã thay đổi. Vui lòng tải lại.");
    }
    available(story.readingLock);
    available(chapter.readingLock);
    available(next);

    const stored = await transaction.get(target);
    const archived = await Promise.all([...candidates].filter((id) => !index.has(id))
      .map(async (id) => ({ id, snapshot: await transaction.get(chapterRef(storyId, id)) })));
    const content = chapter.content || (stored.exists() ? stored.data().content as string : "") || "";
    const context = chapterContext(storyId, chapterId);
    const inner = story.readingLock && content ? await unwrapContent(content, story.readingLock, context) : content;
    const clear = await replaceLayer(inner, chapter.readingLock, undefined, context);
    const changed = next && clear ? await wrapContent(clear, next, context) : clear;
    const protectedContent = story.readingLock && changed ? await wrapContent(changed, story.readingLock, context) : changed;

    const archivedWrites = await Promise.all(archived.map(async ({ id, snapshot: copy }) => {
      const record = copy.data();
      if (!record?.content || (record.readingAliasFor !== chapterId && record.title !== chapter.title)) return null;
      const copyContext = chapterContext(storyId, id);
      const copyInner = story.readingLock
        ? await unwrapContent(record.content, story.readingLock, copyContext)
        : record.content as string;
      // Old imports can have a second document containing the same chapter text.
      if (record.readingAliasFor !== chapterId && (!next || copyInner !== clear)) return null;
      const converted = await replaceLayer(copyInner, chapter.readingLock, next, copyContext);
      const body = story.readingLock ? await wrapContent(converted, story.readingLock, copyContext) : converted;
      return { id, data: clean({ ...record, content: body, readingAliasFor: next ? chapterId : null }) };
    }));

    chapter.readingLock = next;
    chapter.content = "";
    transaction.set(target, chapterDocument(storyId, chapter, protectedContent));
    for (const write of archivedWrites) {
      if (write) transaction.set(chapterRef(storyId, write.id), write.data);
    }
    transaction.update(parent, clean({ volumes: story.volumes, updatedAt: new Date().toISOString() }));
    transaction.set(readingGuardRef(storyId), { revision: crypto.randomUUID(), changing: false });
  });
}

export async function changeStoryReadingLock(
  storyId: string,
  previousId: string | undefined,
  next: ReadingLock | undefined,
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  const parent = storyRef(storyId);
  const guard = readingGuardRef(storyId);
  const revision = crypto.randomUUID();
  const source = await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(parent);
    const story = snapshot.data() as Story | undefined;
    if (!story || story.isDeleted) throw new Error("Không tìm thấy truyện.");
    if (story.readingLock?.id !== previousId || (story.readingChange && story.readingChange.next?.id !== next?.id)) {
      throw new Error("Thông tin khóa đã thay đổi. Vui lòng tải lại.");
    }
    available(story.readingLock);
    available(next);
    transaction.update(parent, clean({ readingChange: { next: next ?? null } }));
    transaction.set(guard, { revision, changing: true });
    return story;
  });

  const existing = await getDocsFromServer(collection(db, "stories", storyId, "chapters"));
  const documents = new Map(existing.docs.filter((snapshot) => snapshot.id !== READING_GUARD)
    .map((snapshot) => [snapshot.id, snapshot.data()]));
  const inlineIds = new Set<string>();
  // Inline chapter content is authoritative when the current index contains it.
  for (const chapter of indexedChapters(source)) {
    if (chapter.content) {
      inlineIds.add(chapter.id);
      documents.set(chapter.id, chapterDocument(storyId, chapter, chapter.content));
    }
  }
  const records = [...documents.entries()];
  for (let offset = 0; offset < records.length; offset += 30) {
    const writes = await Promise.all(records.slice(offset, offset + 30).map(async ([id, record]) => {
      const content = typeof record.content === "string" ? record.content : "";
      const changed = await replaceLayer(content, source.readingLock, next, chapterContext(storyId, id));
      return changed !== content || inlineIds.has(id)
        ? { ref: chapterRef(storyId, id), data: clean({ ...record, content: changed }) }
        : null;
    }));
    await runTransaction(db, async (transaction) => {
      const current = (await transaction.get(guard)).data();
      if (current?.revision !== revision) throw new Error("Thay đổi mật khẩu đã được mở trong phiên khác.");
      for (const write of writes) {
        if (write) transaction.set(write.ref, write.data);
      }
    });
    onProgress?.(Math.min(offset + 30, records.length), records.length);
  }

  await runTransaction(db, async (transaction) => {
    const current = (await transaction.get(guard)).data();
    const snapshot = await transaction.get(parent);
    const story = snapshot.data() as Story | undefined;
    if (current?.revision !== revision || !story?.readingChange || story.isDeleted || story.readingChange.next?.id !== next?.id) {
      throw new Error("Thông tin khóa đã thay đổi. Vui lòng tải lại.");
    }
    const volumes: Volume[] = (story.volumes || []).map((volume) => ({
      ...volume,
      chapters: (volume.chapters || []).map((chapter) => ({ ...chapter, content: "" })),
    }));
    transaction.update(parent, clean({
      readingLock: next ?? null,
      readingChange: null,
      volumes,
      updatedAt: new Date().toISOString(),
    }));
    transaction.set(guard, { revision, changing: false });
  });
}
