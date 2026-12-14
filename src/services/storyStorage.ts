import { Story, Chapter, Volume, UNGROUPED_CHAPTERS_ID } from "../types/story";
import { CreateStoryDto, UpdateStoryDto, CreateChapterDto, UpdateChapterDto, StoryFilterParams } from "../types/api";
import type { ParsedChapter, ParsedVolume } from "./documentParserService";
import { MOCK_STORIES } from "../data/mockStories";
import { db } from "./firebase";
import { chapterContext, contentLockId, encryptChapterContent, sanitizeReadingLock } from "./readingProtection";
import { readingGuardRef } from "./readingLockStore";
import { 
  collection, 
  doc, 
  setDoc, 
  deleteDoc, 
  updateDoc, 
  onSnapshot, 
  increment,
  getDoc,
  getDocFromServer,
  runTransaction,
  Unsubscribe,
  type Transaction
} from "firebase/firestore";

const STORAGE_KEY = "web_doc_truyen_stories_clean_v5";
const BACKUP_KEY = "web_doc_truyen_stories_backup";
const BROADCAST_CHANNEL_NAME = "web_doc_truyen_sync_channel";
const DEFAULT_COVER_IMAGE = "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=600&q=80";
const MAX_COVER_LENGTH = 250_000;

function toFirestoreData(data: any): any {
  if (data === undefined) return null;
  return JSON.parse(JSON.stringify(data));
}

function getCoverImage(value?: string): string {
  const cover = value?.trim() || DEFAULT_COVER_IMAGE;
  if (cover.startsWith("blob:") || cover.length > MAX_COVER_LENGTH) {
    throw new Error("Ảnh bìa không thể lưu. Hãy chọn một tệp ảnh hoặc nhập URL ảnh.");
  }
  return cover;
}

function findOrCreateUngroupedVolume(volumes: Volume[]): Volume {
  const existing = volumes.find((vol) => vol.id === UNGROUPED_CHAPTERS_ID);
  if (existing) return existing;

  const ungrouped: Volume = {
    id: UNGROUPED_CHAPTERS_ID,
    number: volumes.length + 1,
    title: "",
    chapters: [],
  };
  volumes.push(ungrouped);
  return ungrouped;
}

export function normalizeChapterTitle(title: string): string {
  return (title || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[\s\-_:.]+/g, " ")
    .trim();
}

export function getChapterVolumeScope(title: string): string {
  const normalized = (title || "").normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
  return /phiên\s*ngoại|phien\s*ngoai|ngoại\s*truyện|ngoai\s*truyen|hậu\s*truyện|vĩ\s*thanh|lời\s*bạt/.test(normalized)
    ? normalized
    : "";
}

function convertParsedVolumes(parsedVolumes: ParsedVolume[], now: string): Volume[] {
  return parsedVolumes.map((volume, index) => {
    const id = "vol_" + Date.now() + "_" + index + "_" + Math.random().toString(36).substring(2, 6);
    const target = { id, title: volume.title };
    return {
      ...target,
      number: volume.number || index + 1,
      chapters: volume.chapters.map((chapter, chapterIndex) => createImportedChapter(
        chapter, chapter.number || chapterIndex + 1, target, "chap_" + id.slice(4) + "_" + chapterIndex, now
      )),
    };
  });
}

function getLooseChapterKey(scope: string, number: number, title: string): string {
  return JSON.stringify([scope, number, normalizeChapterTitle(title)]);
}

function mergeUngroupedChapters(volumes: Volume[], incoming: Volume[]): void {
  if (!incoming.some((vol) => vol.chapters.length > 0)) return;

  const ungrouped = findOrCreateUngroupedVolume(volumes);
  const key = (chapter: Chapter) =>
    getLooseChapterKey(chapter.sourceExtraVolume || "", chapter.number, chapter.title);
  const existing = new Map(ungrouped.chapters.map((chapter) => [key(chapter), chapter]));
  for (const volume of incoming) {
    const scope = getChapterVolumeScope(volume.title);
    for (const chapter of volume.chapters) {
      chapter.sourceExtraVolume = scope || undefined;
      const previous = existing.get(key(chapter));
      if (previous) {
        if (chapter.content) {
          previous.content = chapter.content;
          previous.wordCount = chapter.wordCount;
          previous.updatedAt = chapter.updatedAt;
        }
      } else {
        chapter.volumeId = ungrouped.id;
        chapter.volumeTitle = "";
        ungrouped.chapters.push(chapter);
        existing.set(key(chapter), chapter);
      }
    }
  }
}

function splitParsedVolumes(volumes: ParsedVolume[], withoutVolumes: boolean) {
  return withoutVolumes
    ? { grouped: [], loose: volumes }
    : { grouped: volumes.filter((volume) => !volume.ungrouped), loose: volumes.filter((volume) => volume.ungrouped) };
}

function createImportedChapter(
  chapter: ParsedChapter,
  number: number,
  volume: Pick<Volume, "id" | "title">,
  id: string,
  now: string,
  previous?: Chapter
): Chapter {
  const content = chapter.content || previous?.content || "";
  const wordCount = chapter.content
    ? chapter.content.trim().split(/\s+/).filter(Boolean).length
    : previous?.wordCount ?? 0;
  return {
    id: previous?.id ?? id,
    number,
    title: chapter.title,
    wordCount: chapter.wordCount || wordCount,
    content,
    volumeId: volume.id,
    volumeTitle: volume.title,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    isActive: previous?.isActive ?? true,
    readingLock: previous?.readingLock,
  };
}

export function deduplicateVolumes(volumes: Volume[], keepEmpty = false): Volume[] {
  if (!Array.isArray(volumes)) return [];

  const seenChapterNums = new Map<string, { volIdx: number; chapIdx: number }>();
  const seenChapterTitles = new Map<string, { volIdx: number; chapIdx: number }>();

  const cleanedVolumes: Volume[] = [];

  volumes.forEach((vol) => {
    if (vol.id === UNGROUPED_CHAPTERS_ID) return;
    const scope = getChapterVolumeScope(vol.title);
    const uniqueChapters: Chapter[] = [];

    (vol.chapters || []).forEach((ch) => {
      const num = typeof ch.number === "number" ? ch.number : 0;
      const normTitle = normalizeChapterTitle(ch.title);
      const numberKey = `${scope}\0${num}`;
      const titleKey = `${scope}\0${normTitle}`;

      const previous = (num > 0 ? seenChapterNums.get(numberKey) : undefined)
        ?? (normTitle ? seenChapterTitles.get(titleKey) : undefined);

      if (previous) {
        // Luôn cập nhật nội dung mới nhất nếu bản ghi mới có nội dung (tránh giữ lại file cũ)
        const prevChap = cleanedVolumes[previous.volIdx]?.chapters[previous.chapIdx];
        if (prevChap) {
          if (ch.content?.trim() && (prevChap.id === ch.id || !contentLockId(ch.content))) {
            prevChap.content = ch.content;
            prevChap.wordCount = ch.wordCount || ch.content.trim().split(/\s+/).length;
            prevChap.updatedAt = new Date().toISOString();
          }
          if (ch.title) prevChap.title = ch.title;
        }
        return; // Skip duplicate instance!
      }

      const currentChapIdx = uniqueChapters.length;
      if (num > 0) seenChapterNums.set(numberKey, { volIdx: cleanedVolumes.length, chapIdx: currentChapIdx });
      if (normTitle) seenChapterTitles.set(titleKey, { volIdx: cleanedVolumes.length, chapIdx: currentChapIdx });

      uniqueChapters.push(ch);
    });

    if (uniqueChapters.length > 0 || !vol.id || (keepEmpty && vol.chapters?.length === 0)) {
      cleanedVolumes.push({
        ...vol,
        number: cleanedVolumes.length + 1,
        chapters: uniqueChapters,
      });
    }
  });

  const ungrouped = volumes.find((vol) => vol.id === UNGROUPED_CHAPTERS_ID);
  if (ungrouped?.chapters.length) {
    cleanedVolumes.push({ ...ungrouped, number: cleanedVolumes.length + 1, chapters: [...ungrouped.chapters] });
  }
  cleanedVolumes.forEach((vol) => vol.chapters.sort((a, b) => a.number - b.number));
  return cleanedVolumes;
}

function sanitizeStory(story: any): Story | null {
  if (!story || typeof story !== "object" || !story.title) return null;

  const rawVolumes: Volume[] = Array.isArray(story.volumes)
    ? story.volumes.map((v: any, vIdx: number) => ({
        id: v.id || "vol_" + (vIdx + 1),
        number: typeof v.number === "number" ? v.number : vIdx + 1,
        title: v.id === UNGROUPED_CHAPTERS_ID ? "" : v.title || "Mục lục " + (vIdx + 1),
        chapters: Array.isArray(v.chapters)
          ? v.chapters.map((c: any, cIdx: number) => ({
              id: c.id || "chap_" + (cIdx + 1),
              number: typeof c.number === "number" ? c.number : cIdx + 1,
              title: c.title || "Chương " + (cIdx + 1),
              wordCount: typeof c.wordCount === "number" ? c.wordCount : (c.content ? c.content.trim().split(/\s+/).length : 0),
              updatedAt: c.updatedAt || new Date().toISOString(),
              createdAt: c.createdAt || new Date().toISOString(),
              volumeId: v.id || "vol_" + (vIdx + 1),
              volumeTitle: v.id === UNGROUPED_CHAPTERS_ID ? "" : v.title || "Mục lục " + (vIdx + 1),
              sourceExtraVolume: c.sourceExtraVolume,
              readingLock: sanitizeReadingLock(c.readingLock),
              content: typeof c.content === "string" ? c.content : "",
              isActive: c.isActive !== false,
            }))
          : [],
      }))
    : [];

  const volumes = deduplicateVolumes(rawVolumes, true);

  return {
    id: String(story.id || "story_" + Date.now()),
    title: String(story.title || "").trim(),
    hanVietTitle: story.hanVietTitle ? String(story.hanVietTitle).trim() : undefined,
    author: String(story.author || "Chưa rõ").trim(),
    originalStatus: story.originalStatus,
    editStatus: story.editStatus,
    status: story.status || "Đang ra",
    genres: Array.isArray(story.genres) ? story.genres : ["Huyền Huyễn"],
    editor: story.editor,
    editorBeta: story.editorBeta,
    coverCredit: story.coverCredit,
    readingLock: sanitizeReadingLock(story.readingLock),
    readingChange: story.readingChange ? { next: sanitizeReadingLock(story.readingChange.next) ?? null } : undefined,
    privateReading: story.privateReading === true || undefined,
    listedWhileLocked: story.listedWhileLocked === true || undefined,
    coverImage: story.coverImage || DEFAULT_COVER_IMAGE,
    convertSource: story.convertSource,
    convertLink: story.convertLink,
    description: typeof story.description === "string" ? story.description : "",
    warning: story.warning,
    rating: typeof story.rating === "number" ? story.rating : 5.0,
    ratingCount: typeof story.ratingCount === "number" ? story.ratingCount : 1,
    views: typeof story.views === "number" ? story.views : 0,
    favorites: typeof story.favorites === "number" ? story.favorites : 0,
    updatedAt: story.updatedAt || new Date().toISOString(),
    createdAt: story.createdAt || new Date().toISOString(),
    volumes,
    featured: !!story.featured,
    hot: !!story.hot,
    isActive: story.isActive !== false,
    isDeleted: !!story.isDeleted,
    deletedAt: story.deletedAt,
  };
}

class StoryStorageService {
  private channel: BroadcastChannel | null = null;
  private listeners: Set<() => void> = new Set();
  private firestoreUnsub: Unsubscribe | null = null;
  private cachedStories: Story[] = [];

  constructor() {
    this.cachedStories = this.loadFromLocalStorage();

    if (typeof window !== "undefined") {
      try {
        this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.channel.onmessage = (event) => {
          if (event.data?.type === "STORIES_UPDATED") {
            this.notifyListeners();
          }
        };
      } catch (e) {
        console.warn("BroadcastChannel not supported", e);
      }

      window.addEventListener("storage", (event) => {
        if (event.key === STORAGE_KEY || event.key === BACKUP_KEY) {
          this.cachedStories = this.loadFromLocalStorage();
          this.notifyListeners();
        }
      });

      this.initFirestoreSync();
    }
  }

  public destroy(): void {
    if (this.firestoreUnsub) {
      this.firestoreUnsub();
      this.firestoreUnsub = null;
    }
  }

  private initFirestoreSync(): void {
    try {
      const storiesCol = collection(db, "stories");
      this.firestoreUnsub = onSnapshot(
        storiesCol,
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.hasPendingWrites) return;
          if (!snapshot.empty) {
            const remoteStories: Story[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data();
              const sanitized = sanitizeStory({ ...data, id: docSnap.id });
              if (sanitized) {
                // If local memory cache has existing chapter contents, preserve only the content text if story was not updated on server
                const existing = this.cachedStories.find((s) => s.id === sanitized.id);
                if (existing && Array.isArray(existing.volumes)) {
                  const isServerNewer = !!(sanitized.updatedAt && existing.updatedAt && sanitized.updatedAt > existing.updatedAt);
                  sanitized.volumes.forEach((rVol) => {
                    const lVol = existing.volumes.find((v) => v.id === rVol.id);
                    if (lVol && Array.isArray(lVol.chapters)) {
                      rVol.chapters.forEach((rCh) => {
                        if (!rCh.content && !isServerNewer && !sanitized.readingLock && !sanitized.readingChange && !rCh.readingLock) {
                          const lCh = lVol.chapters.find((c) => c.id === rCh.id);
                          if (lCh && lCh.content) {
                            rCh.content = lCh.content;
                          }
                        }
                      });
                    }
                  });
                }
                remoteStories.push(sanitized);
              }
            });

            this.cachedStories = remoteStories;
            this.saveToLocalStorage(remoteStories);
            this.notifyListeners();
          } else if (snapshot.empty && this.cachedStories.length === 0) {
            this.seedMockStoriesToFirestore();
          }
        },
        (error) => {
          console.warn("Firestore snapshot error, using offline local cache:", error);
        }
      );
    } catch (err) {
      console.warn("Could not start Firestore listener:", err);
    }
  }

  private async seedMockStoriesToFirestore(): Promise<void> {
    if (!Array.isArray(MOCK_STORIES) || MOCK_STORIES.length === 0) return;
    try {
      for (const s of MOCK_STORIES) {
        const sanitized = sanitizeStory(s);
        if (sanitized) {
          await setDoc(doc(db, "stories", sanitized.id), toFirestoreData(sanitized));
        }
      }
    } catch (e) {
      console.warn("Auto-seed error:", e);
    }
  }

  private loadFromLocalStorage(): Story[] {
    if (typeof window === "undefined") return [];
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      if (data !== null) {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) {
          return parsed.map(sanitizeStory).filter(Boolean) as Story[];
        }
      }
    } catch (e) {
      console.warn("Error reading localStorage", e);
    }

    if (Array.isArray(MOCK_STORIES) && MOCK_STORIES.length > 0) {
      return MOCK_STORIES.map(sanitizeStory).filter(Boolean) as Story[];
    }
    return [];
  }

  private saveToLocalStorage(stories: Story[]): void {
    if (typeof window === "undefined") return;
    try {
      // Bỏ nội dung text chương khi lưu localStorage để dung lượng < 200KB, lưu siêu tốc 1ms và không bị đầy quota
      const lightweight = stories.map((s) => ({
        ...s,
        volumes: s.volumes?.map((v) => ({
          ...v,
          chapters: v.chapters?.map((c) => ({
            ...c,
            content: "",
          })),
        })),
      }));
      const json = JSON.stringify(lightweight);
      localStorage.setItem(STORAGE_KEY, json);
      localStorage.setItem(BACKUP_KEY, json);
    } catch (e) {
      console.warn("Error writing localStorage", e);
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(): void {
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch (err) {
        console.error("Error in storage listener:", err);
      }
    });
  }

  private broadcastChange(): void {
    this.saveToLocalStorage(this.cachedStories);
    this.notifyListeners();
    if (this.channel) {
      this.channel.postMessage({ type: "STORIES_UPDATED", timestamp: Date.now() });
    }
  }

  private cacheSavedStory(story: Story): void {
    const index = this.cachedStories.findIndex((item) => item.id === story.id);
    if (index === -1) {
      this.cachedStories.unshift(story);
    } else {
      this.cachedStories[index] = story;
    }
    this.broadcastChange();
  }

  public async saveStoryToFirestore(
    story: Story,
    onProgress?: (percent: number, msg: string) => void,
    editedChapterId?: string
  ): Promise<void> {
    const sanitized = sanitizeStory(story);
    if (!sanitized) throw new Error("Tiêu đề truyện không được để trống");

    const parent = doc(db, "stories", story.id);
    const guard = readingGuardRef(story.id);
    const revision = (await getDocFromServer(guard)).data()?.revision;
    if (revision) {
      const live = (await getDocFromServer(parent)).data() as Story | undefined;
      const lockIds = new Map(live?.volumes?.flatMap((volume) =>
        (volume.chapters || []).map((chapter) => [chapter.id, chapter.readingLock?.id] as const)));
      if (live?.readingChange || live?.readingLock?.id !== sanitized.readingLock?.id ||
        sanitized.volumes.some((volume) => volume.chapters.some((chapter) =>
          lockIds.has(chapter.id) && lockIds.get(chapter.id) !== chapter.readingLock?.id))) {
        throw new Error("Mật khẩu của truyện hoặc chương vừa thay đổi. Vui lòng tải lại trang.");
      }
    }

    const write = (operation: (transaction: Transaction) => void) => runTransaction(db, async (transaction) => {
      const current = (await transaction.get(guard)).data();
      if (current?.changing || current?.revision !== revision) {
        throw new Error("Mật khẩu đang được cập nhật. Vui lòng tải lại trang.");
      }
      operation(transaction);
    });

    onProgress?.(45, "Đang chuẩn bị dữ liệu truyện...");
    const chapters = sanitized.volumes.flatMap((volume) => volume.chapters);
    const hasProtection = !!sanitized.readingLock || chapters.some((chapter) => chapter.readingLock);
    if (hasProtection) {
      await Promise.all(chapters.filter((chapter) => chapter.content).map(async (chapter) => {
        chapter.content = await encryptChapterContent(
          chapter.content, chapterContext(story.id, chapter.id), sanitized.readingLock, chapter.readingLock
        );
      }));
    }

    const firestoreData = toFirestoreData(sanitized);
    const splitContent = hasProtection || new TextEncoder().encode(JSON.stringify(firestoreData)).byteLength > 600000;
    const chapterDocument = (chapter: Chapter) => toFirestoreData({ ...chapter, storyId: story.id });

    if (splitContent) {
      const chaptersWithContent = chapters.filter((chapter) => chapter.content);
      for (const chapter of (firestoreData.volumes as Volume[]).flatMap((volume) => volume.chapters)) {
        chapter.content = "";
      }

      // Store the chapter documents before publishing the index that references them.
      const chunkSize = 50;
      for (let index = 0; index < chaptersWithContent.length; index += chunkSize) {
        const chunk = chaptersWithContent.slice(index, index + chunkSize);
        const completed = index + chunk.length;
        onProgress?.(
          50 + Math.round(completed / chaptersWithContent.length * 45),
          `Đang đồng bộ chương ${completed}/${chaptersWithContent.length}...`
        );
        await write((transaction) => {
          for (const chapter of chunk) {
            transaction.set(doc(db, "stories", story.id, "chapters", chapter.id), chapterDocument(chapter));
          }
        });
      }
    }

    onProgress?.(96, "Đang lưu mục lục...");
    await write((transaction) => {
      const editedChapter = !splitContent && chapters.find((chapter) => chapter.id === editedChapterId);
      if (editedChapter) {
        transaction.set(doc(db, "stories", story.id, "chapters", editedChapter.id), chapterDocument(editedChapter));
      }
      transaction.set(parent, firestoreData);
    });
    if (hasProtection) story.volumes = sanitized.volumes;
  }

  // --- CRUD METHODS (Realtime Cloud Firestore + Instant Optimistic Cache) ---

  public getStories(params: StoryFilterParams = {}): Story[] {
    let stories = [...this.cachedStories];

    stories = stories.filter((s) => !s.isDeleted);

    if (!params.includeInactive) {
      stories = stories.filter((s) => s.isActive !== false);
    }

    if (params.status && params.status !== "Tất cả") {
      stories = stories.filter((s) => s.status === params.status);
    }

    if (params.genre && params.genre !== "Tất cả") {
      stories = stories.filter((s) => s.genres.includes(params.genre as any));
    }

    if (params.search && params.search.trim()) {
      const q = params.search.toLowerCase().trim();
      stories = stories.filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.author.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q)
      );
    }

    if (params.sortBy) {
      const order = params.order === "asc" ? 1 : -1;
      stories.sort((a, b) => {
        if (params.sortBy === "views") return (a.views - b.views) * order;
        if (params.sortBy === "rating") return (a.rating - b.rating) * order;
        if (params.sortBy === "title") return a.title.localeCompare(b.title) * order;
        if (params.sortBy === "updatedAt") {
          return (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()) * order;
        }
        return 0;
      });
    }

    return stories;
  }

  public getStoryById(id: string, includeInactive = false): Story | null {
    const story = this.cachedStories.find((s) => s.id === id && !s.isDeleted);
    if (!story) return null;
    if (!includeInactive && story.isActive === false) return null;
    return JSON.parse(JSON.stringify(story));
  }

  public async createStory(dto: CreateStoryDto): Promise<Story> {
    const now = new Date().toISOString();
    const newStory: Story = {
      id: "story_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
      title: dto.title.trim(),
      hanVietTitle: dto.hanVietTitle,
      author: dto.author || "Chưa rõ",
      originalStatus: dto.originalStatus,
      editStatus: dto.editStatus,
      status: dto.status || "Đang ra",
      genres: dto.genres || ["Huyền Huyễn"],
      editor: dto.editor,
      editorBeta: dto.editorBeta,
      coverCredit: dto.coverCredit,
      coverImage: getCoverImage(dto.coverImage),
      convertSource: dto.convertSource,
      convertLink: dto.convertLink,
      description: dto.description || "",
      warning: dto.warning,
      rating: 5.0,
      ratingCount: 1,
      views: 0,
      favorites: 0,
      createdAt: now,
      updatedAt: now,
      volumes: [],
      isActive: dto.isActive !== false,
      hot: dto.hot || false,
      featured: dto.featured || false,
    };

    await this.saveStoryToFirestore(newStory);
    this.cacheSavedStory(newStory);
    return newStory;
  }

  public async updateStory(id: string, dto: UpdateStoryDto): Promise<Story | null> {
    const current = this.cachedStories.find((s) => s.id === id && !s.isDeleted);
    if (!current) return null;

    const changes: UpdateStoryDto & { updatedAt: string } = {
      ...dto,
      updatedAt: new Date().toISOString(),
    };
    if (dto.coverImage !== undefined && dto.coverImage !== current.coverImage) {
      changes.coverImage = getCoverImage(dto.coverImage);
    }

    const firestoreChanges = toFirestoreData(changes);
    await updateDoc(doc(db, "stories", id), firestoreChanges);
    const latest = this.cachedStories.find((s) => s.id === id && !s.isDeleted) || current;
    const updated = { ...latest, ...firestoreChanges };
    this.cacheSavedStory(updated);
    return updated;
  }

  public deleteStory(id: string, soft = false): boolean {
    const index = this.cachedStories.findIndex((s) => s.id === id);
    if (index === -1) return false;

    if (soft) {
      this.cachedStories[index].isDeleted = true;
      this.cachedStories[index].deletedAt = new Date().toISOString();
      this.saveStoryToFirestore(this.cachedStories[index]).catch((err) =>
        console.error("Firestore soft delete error:", err)
      );
    } else {
      this.cachedStories.splice(index, 1);
      deleteDoc(doc(db, "stories", id)).catch((err) =>
        console.error("Firestore delete error:", err)
      );
    }

    this.broadcastChange();
    return true;
  }

  public restoreStory(id: string): Story | null {
    const story = this.cachedStories.find((s) => s.id === id);
    if (!story) return null;

    story.isDeleted = false;
    story.deletedAt = undefined;
    story.updatedAt = new Date().toISOString();
    this.broadcastChange();

    this.saveStoryToFirestore(story).catch((err) =>
      console.error("Firestore restore error:", err)
    );

    return story;
  }

  public toggleStoryStatus(id: string): Story | null {
    return this.toggleStoryActive(id);
  }

  public toggleStoryActive(id: string): Story | null {
    const story = this.cachedStories.find((s) => s.id === id);
    if (!story) return null;

    story.isActive = !story.isActive;
    story.updatedAt = new Date().toISOString();
    this.broadcastChange();

    this.saveStoryToFirestore(story).catch((err) =>
      console.error("Firestore toggle status error:", err)
    );

    return story;
  }

  public async addVolume(storyId: string, title: string, number?: number): Promise<Volume | null> {
    const story = this.getStoryById(storyId, true);
    if (!story) return null;

    const nextNumber = story.volumes.filter((vol) => vol.id !== UNGROUPED_CHAPTERS_ID).length + 1;
    const newVolume: Volume = {
      id: "vol_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      number: number || nextNumber,
      title: title || "Mục lục " + nextNumber,
      chapters: [],
    };

    const ungroupedIndex = story.volumes.findIndex((vol) => vol.id === UNGROUPED_CHAPTERS_ID);
    story.volumes.splice(ungroupedIndex === -1 ? story.volumes.length : ungroupedIndex, 0, newVolume);
    story.updatedAt = new Date().toISOString();
    await this.saveStoryToFirestore(story);
    this.cacheSavedStory(story);
    return newVolume;
  }

  public updateVolume(storyId: string, volumeId: string, newTitle: string): Volume | null {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return null;

    const vol = story.volumes.find((v) => v.id === volumeId);
    if (!vol || vol.id === UNGROUPED_CHAPTERS_ID) return null;

    vol.title = newTitle.trim() || vol.title;
    story.updatedAt = new Date().toISOString();
    this.broadcastChange();

    this.saveStoryToFirestore(story).catch((err) =>
      console.error("Firestore updateVolume error:", err)
    );

    return vol;
  }

  public deleteVolume(storyId: string, volumeId: string): boolean {
    return this.deleteVolumes(storyId, [volumeId]);
  }

  public deleteVolumes(storyId: string, volumeIds: string[]): boolean {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story || story.readingChange) return false;

    const idSet = new Set(volumeIds.filter((id) => id !== UNGROUPED_CHAPTERS_ID));
    const deletedVols = story.volumes.filter((v) => idSet.has(v.id));
    if (deletedVols.length === 0) return false;

    story.volumes = story.volumes.filter((v) => !idSet.has(v.id));
    // Re-index remaining volumes
    story.volumes.forEach((v, idx) => {
      v.number = idx + 1;
    });
    story.updatedAt = new Date().toISOString();
    this.broadcastChange();

    this.saveStoryToFirestore(story).then(() => Promise.all(
      deletedVols.flatMap((volume) => volume.chapters).map((chapter) =>
        deleteDoc(doc(db, "stories", storyId, "chapters", chapter.id)))
    )).catch((err) => console.error("Firestore deleteVolumes error:", err));

    return true;
  }

  public deleteAllVolumes(storyId: string): boolean {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return false;
    const allIds = story.volumes.map((v) => v.id);
    return this.deleteVolumes(storyId, allIds);
  }

  public async ungroupVolumes(storyId: string, volumeIds: string[]): Promise<boolean> {
    const ids = new Set(volumeIds.filter((id) => id !== UNGROUPED_CHAPTERS_ID));
    if (!ids.size) return false;

    const ref = doc(db, "stories", storyId);
    const updated = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(ref);
      const current = snapshot.data();
      if (!current || current.isDeleted || !Array.isArray(current.volumes)) return null;
      if (current.readingChange) throw new Error("Hãy hoàn tất cập nhật mật khẩu truyện trước.");

      const storedVolumes = (current.volumes as Volume[]).map((vol, index) => ({
        ...vol,
        id: vol.id || "vol_" + (index + 1),
      }));
      const removed = storedVolumes.filter((vol) => ids.has(vol.id));
      if (!removed.length) return null;

      const volumes = storedVolumes.filter((vol) => !ids.has(vol.id) && vol.id !== UNGROUPED_CHAPTERS_ID);
      const existing = storedVolumes.find((vol) => vol.id === UNGROUPED_CHAPTERS_ID);
      const chapters = [...(existing?.chapters || [])];
      for (const volume of removed) {
        const source = getChapterVolumeScope(volume.title);
        for (const chapter of volume.chapters || []) {
          chapters.push({
            ...chapter,
            sourceExtraVolume: source || undefined,
            volumeId: UNGROUPED_CHAPTERS_ID,
            volumeTitle: "",
          });
        }
      }
      if (chapters.length) {
        chapters.sort((a, b) => a.number - b.number);
        findOrCreateUngroupedVolume(volumes).chapters = chapters;
      }
      const changes = {
        volumes: volumes.map((volume, index) => ({ ...volume, number: index + 1 })),
        updatedAt: new Date().toISOString(),
      };
      transaction.update(ref, toFirestoreData(changes));
      return sanitizeStory({ ...current, ...changes, id: storyId });
    });

    if (!updated) return false;
    this.cacheSavedStory(updated);
    return true;
  }

  public reorderVolumes(storyId: string, orderedVolumeIds: string[]): boolean {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return false;

    const volumeMap = new Map(story.volumes.map((v) => [v.id, v]));
    const ungrouped = volumeMap.get(UNGROUPED_CHAPTERS_ID);
    volumeMap.delete(UNGROUPED_CHAPTERS_ID);
    const newVolumes: Volume[] = [];

    orderedVolumeIds.forEach((id, idx) => {
      const vol = volumeMap.get(id);
      if (vol) {
        vol.number = idx + 1;
        newVolumes.push(vol);
        volumeMap.delete(id);
      }
    });

    // Append any remaining volumes
    volumeMap.forEach((vol) => {
      vol.number = newVolumes.length + 1;
      newVolumes.push(vol);
    });

    if (ungrouped) newVolumes.push({ ...ungrouped, number: newVolumes.length + 1 });
    story.volumes = newVolumes;
    story.updatedAt = new Date().toISOString();
    this.broadcastChange();

    this.saveStoryToFirestore(story).catch((err) =>
      console.error("Firestore reorderVolumes error:", err)
    );

    return true;
  }

  public reorderChapters(storyId: string, volumeId: string, orderedChapterIds: string[]): boolean {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return false;

    const vol = story.volumes.find((v) => v.id === volumeId);
    if (!vol) return false;

    const chapterMap = new Map(vol.chapters.map((c) => [c.id, c]));
    const newChapters: Chapter[] = [];

    orderedChapterIds.forEach((id, idx) => {
      const ch = chapterMap.get(id);
      if (ch) {
        ch.number = idx + 1;
        newChapters.push(ch);
        chapterMap.delete(id);
      }
    });

    chapterMap.forEach((ch) => {
      ch.number = newChapters.length + 1;
      newChapters.push(ch);
    });

    vol.chapters = newChapters;
    story.updatedAt = new Date().toISOString();
    this.broadcastChange();

    this.saveStoryToFirestore(story).catch((err) =>
      console.error("Firestore reorderChapters error:", err)
    );

    return true;
  }

  public async createChapter(storyIdOrDto: string | CreateChapterDto, maybeDto?: CreateChapterDto): Promise<Chapter | null> {
    const dto = typeof storyIdOrDto === "string" ? maybeDto! : storyIdOrDto;
    const storyId = typeof storyIdOrDto === "string" ? storyIdOrDto : dto.storyId;
    return this.addChapter(storyId, dto);
  }

  public async addChapter(storyId: string, dto: CreateChapterDto): Promise<Chapter | null> {
    const story = this.getStoryById(storyId, true);
    if (!story) return null;

    const requestedTitle = dto.volumeTitle?.trim();
    let targetVol = dto.volumeId
      ? story.volumes.find((v) => v.id === dto.volumeId)
      : story.volumes.find((v) => requestedTitle && v.title === requestedTitle);
    if (!dto.volumeId && !requestedTitle) {
      targetVol = findOrCreateUngroupedVolume(story.volumes);
    }
    if (dto.volumeId && !targetVol) throw new Error("Không tìm thấy mục lục đã chọn");
    if (!targetVol) {
      targetVol = {
        id: "vol_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
        number: story.volumes.filter((vol) => vol.id !== UNGROUPED_CHAPTERS_ID).length + 1,
        title: requestedTitle!,
        chapters: [],
      };
      const ungroupedIndex = story.volumes.findIndex((vol) => vol.id === UNGROUPED_CHAPTERS_ID);
      story.volumes.splice(ungroupedIndex === -1 ? story.volumes.length : ungroupedIndex, 0, targetVol);
    }

    const now = new Date().toISOString();
    const newChapter: Chapter = {
      id: "chap_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
      number: dto.number || story.volumes.reduce(
        (max, vol) => vol.chapters.reduce((last, chapter) => Math.max(last, chapter.number), max), 0
      ) + 1,
      title: dto.title,
      wordCount: dto.content ? dto.content.trim().split(/\s+/).length : 0,
      content: dto.content,
      volumeId: targetVol.id,
      volumeTitle: targetVol.title,
      createdAt: now,
      updatedAt: now,
      isActive: dto.isActive !== false,
    };

    targetVol.chapters.push(newChapter);
    story.updatedAt = now;
    await this.saveStoryToFirestore(story);
    this.cacheSavedStory(story);
    return newChapter;
  }

  public async updateChapter(storyId: string, chapterId: string, dto: UpdateChapterDto): Promise<Chapter | null> {
    const currentStory = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!currentStory) return null;
    const story = structuredClone(currentStory);
    const chapter = story.volumes.flatMap((volume) => volume.chapters).find((item) => item.id === chapterId);
    if (!chapter) return null;

    Object.assign(chapter, dto, {
      wordCount: dto.content ? dto.content.trim().split(/\s+/).length : chapter.wordCount,
      updatedAt: new Date().toISOString(),
    });
    story.updatedAt = chapter.updatedAt;
    await this.saveStoryToFirestore(story, undefined, chapterId);
    this.cacheSavedStory(story);
    return story.volumes.flatMap((volume) => volume.chapters).find((item) => item.id === chapterId) ?? null;
  }

  public async deleteChapters(storyId: string, chapterIds: string[]): Promise<number> {
    const ids = [...new Set(chapterIds)];
    const storyRef = doc(db, "stories", storyId);
    const batchSize = 50;
    let deleted = 0;

    try {
      for (let offset = 0; offset < ids.length; offset += batchSize) {
        const batchIds = new Set(ids.slice(offset, offset + batchSize));
        const result = await runTransaction(db, async (transaction) => {
          const snapshot = await transaction.get(storyRef);
          const current = snapshot.data();
          if (!current || current.isDeleted || !Array.isArray(current.volumes)) return null;
          if (current.readingChange) throw new Error("Hãy hoàn tất cập nhật mật khẩu truyện trước.");

          const removed = new Set<string>();
          const volumes = (current.volumes as Volume[]).map((volume) => ({
            ...volume,
            chapters: (volume.chapters || [])
              .map((chapter, index) => chapter.id ? chapter : { ...chapter, id: "chap_" + (index + 1) })
              .filter((chapter) => {
                if (!batchIds.has(chapter.id)) return true;
                removed.add(chapter.id);
                return false;
              }),
          })).filter((volume) => volume.id !== UNGROUPED_CHAPTERS_ID || volume.chapters.length > 0);
          if (removed.size === 0) return null;

          const changes = { volumes, updatedAt: new Date().toISOString() };
          transaction.update(storyRef, toFirestoreData(changes));
          for (const id of removed) {
            transaction.delete(doc(db, "stories", storyId, "chapters", id));
          }
          return { story: sanitizeStory({ ...current, ...changes, id: storyId }), count: removed.size };
        });

        if (result) {
          deleted += result.count;
          if (result.story) this.cacheSavedStory(result.story);
        }
      }
    } catch (error) {
      if (deleted === 0) throw error;
      const detail = error instanceof Error ? error.message : "Lỗi khi lưu";
      throw new Error(`Đã xoá ${deleted} chương. Lần xoá tiếp theo gặp lỗi: ${detail}`);
    }
    return deleted;
  }

  public toggleChapterStatus(storyId: string, chapterId: string): Chapter | null {
    return this.toggleChapterActive(storyId, chapterId);
  }

  public toggleChapterActive(storyId: string, chapterId: string): Chapter | null {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return null;

    for (const vol of story.volumes) {
      const ch = vol.chapters.find((c) => c.id === chapterId);
      if (ch) {
        ch.isActive = !ch.isActive;
        story.updatedAt = new Date().toISOString();
        this.broadcastChange();

        this.saveStoryToFirestore(story).catch((err) =>
          console.error("Firestore toggleChapter error:", err)
        );

        return ch;
      }
    }
    return null;
  }

  public async getChapter(storyId: string, chapterId: string, includeInactive = false): Promise<Chapter | null> {
    let story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) {
      const localList = this.loadFromLocalStorage();
      story = localList.find((s) => s.id === storyId && !s.isDeleted);
      if (story) {
        this.cachedStories.push(story);
      }
    }

    if (!story) {
      try {
        const snap = await getDoc(doc(db, "stories", storyId));
        if (snap.exists()) {
          const raw = { id: snap.id, ...snap.data() };
          const sanitized = sanitizeStory(raw);
          if (sanitized && !sanitized.isDeleted) {
            story = sanitized;
            this.cachedStories.push(story);
          }
        }
      } catch (err) {
        console.warn("getChapter story fallback fetch failed:", err);
      }
    }

    if (!story) {
      try {
        const snap = await getDoc(doc(db, "stories", storyId, "chapters", chapterId));
        if (snap.exists()) {
          const data = snap.data();
          if (data?.content) {
            return {
              id: chapterId,
              number: data.number || 1,
              title: data.title || "",
              content: data.content,
              wordCount: data.wordCount || (data.content ? data.content.trim().split(/\s+/).length : 0),
              volumeId: data.volumeId || "",
              volumeTitle: data.volumeTitle || "",
              createdAt: data.createdAt || "",
              updatedAt: data.updatedAt || "",
              isActive: data.isActive !== false,
            };
          }
        }
      } catch (e) {
        console.warn("Direct chapter fallback failed:", e);
      }
      return null;
    }

    for (const vol of story.volumes) {
      const ch = vol.chapters.find((c) => c.id === chapterId);
      if (ch) {
        if (!includeInactive && ch.isActive === false) return null;
        if (ch.content && ch.content.trim().length > 0) {
          return ch;
        }

        try {
          const snap = await getDoc(doc(db, "stories", storyId, "chapters", chapterId));
          if (snap.exists()) {
            const data = snap.data();
            if (data?.content) {
              ch.content = data.content;
              this.broadcastChange();
              return ch;
            }
          }
        } catch (e) {
          console.warn("Could not fetch subcollection chapter:", e);
        }

        return ch;
      }
    }

    try {
      const snap = await getDoc(doc(db, "stories", storyId, "chapters", chapterId));
      if (snap.exists()) {
        const data = snap.data();
        if (data?.content) {
          return {
            id: chapterId,
            number: data.number || 1,
            title: data.title || "",
            content: data.content,
            wordCount: data.wordCount || (data.content ? data.content.trim().split(/\s+/).length : 0),
            volumeId: data.volumeId || "",
            volumeTitle: data.volumeTitle || "",
            createdAt: data.createdAt || "",
            updatedAt: data.updatedAt || "",
            isActive: data.isActive !== false,
          };
        }
      }
    } catch (e) {
      console.warn("Could not fetch subcollection chapter:", e);
    }

    return null;
  }

  public incrementStoryViews(storyId: string, _arg2?: any): void {
    const story = this.cachedStories.find((s) => s.id === storyId);
    if (story) {
      story.views = (story.views || 0) + 1;
      this.broadcastChange();

      updateDoc(doc(db, "stories", storyId), {
        views: increment(1),
      }).catch((err) => console.warn("Firestore incrementViews error:", err));
    }
  }

  public async importParsedVolumes(
    storyId: string,
    parsedVolumes: ParsedVolume[],
    replaceExisting = false,
    onProgress?: (percent: number, msg: string) => void,
    withoutVolumes = false
  ): Promise<Story | null> {
    onProgress?.(5, "Đang kiểm tra thông tin truyện đích...");
    let story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) {
      const localList = this.loadFromLocalStorage();
      story = localList.find((s) => s.id === storyId && !s.isDeleted);
      if (story) {
        this.cachedStories.push(story);
      }
    }

    if (!story) {
      try {
        const snap = await getDoc(doc(db, "stories", storyId));
        if (snap.exists()) {
          const raw = { id: snap.id, ...snap.data() };
          const sanitized = sanitizeStory(raw);
          if (sanitized && !sanitized.isDeleted) {
            story = sanitized;
            this.cachedStories.push(story);
          }
        }
      } catch (err) {
        console.warn("Firestore fallback fetch failed:", err);
      }
    }

    if (!story) {
      console.error("Story not found:", storyId);
      throw new Error(`Không tìm thấy truyện đích (ID: ${storyId})`);
    }

    onProgress?.(15, `Đang xử lý ${parsedVolumes.length} Mục lục...`);
    await new Promise((r) => setTimeout(r, 20));

    const now = new Date().toISOString();
    const { grouped, loose } = splitParsedVolumes(parsedVolumes, withoutVolumes);

    story = structuredClone(story);
    if (replaceExisting) {
      if (story.volumes.some((volume) => volume.chapters.some((chapter) => chapter.readingLock))) {
        throw new Error("Truyện có chương đặt mật khẩu. Hãy chọn Gộp & Cập nhật để giữ mật khẩu từng chương.");
      }
      story.volumes = deduplicateVolumes(convertParsedVolumes(grouped, now));
    } else if (grouped.length > 0) {
      // Gộp thông minh O(N): Pre-index để xử lý tức thì không gây nghẽn CPU
      const ungrouped = story.volumes.find((vol) => vol.id === UNGROUPED_CHAPTERS_ID);
      const currentVolumes = story.volumes.filter((vol) => vol.id !== UNGROUPED_CHAPTERS_ID);
      const looseKey = (chapter: Chapter) => getLooseChapterKey(chapter.sourceExtraVolume || "", chapter.number, chapter.title);
      const looseByKey = new Map(ungrouped?.chapters.map((chapter) => [looseKey(chapter), chapter]));
      const movedLooseKeys = new Set<string>();
      const takeLooseChapter = (chapter: ParsedChapter, number: number, scope: string) => {
        const key = getLooseChapterKey(scope, number, chapter.title);
        const previous = looseByKey.get(key);
        if (previous) {
          movedLooseKeys.add(key);
          looseByKey.delete(key);
        }
        return previous;
      };

      // Pre-index existing volumes metadata for instant matching
      const existingVolMeta = currentVolumes.map((v) => {
        const vNorm = (v.title || "").trim().toLowerCase();
        const scope = getChapterVolumeScope(v.title);
        const vRange = (v.title || "").match(/[\(\[【]\s*(\d{1,5})\s*[-–—]\s*(\d{1,5})\s*[\)\]】]/);
        const vFrom = vRange ? parseInt(vRange[1], 10) : 0;
        const vTo = vRange ? parseInt(vRange[2], 10) : 0;
        const numSet = new Set(v.chapters.map((c) => c.number).filter((n) => n > 0));
        return { vNorm, vFrom, vTo, numSet, scope };
      });

      // Map ghi nhận volume nào sở hữu chương nào từ đợt nạp này:
      const targetVolByChapNum = new Map<string, string>();
      const targetVolByChapTitle = new Map<string, string>();

      grouped.forEach((pv, vIdx) => {
        const normalizedPvTitle = (pv.title || "").trim().toLowerCase();
        const scope = getChapterVolumeScope(pv.title);
        
        // 1. Tìm xem có Mục lục cũ nào trùng tiêu đề hoặc trùng dải chương không
        const pvRange = (pv.title || "").match(/[\(\[【]\s*(\d{1,5})\s*[-–—]\s*(\d{1,5})\s*[\)\]】]/);
        const pvFrom = pvRange ? parseInt(pvRange[1], 10) : (pv.chapters.length > 0 ? Math.min(...pv.chapters.map(c => c.number).filter(n => n > 0)) : 0);
        const pvTo = pvRange ? parseInt(pvRange[2], 10) : (pv.chapters.length > 0 ? Math.max(...pv.chapters.map(c => c.number).filter(n => n > 0)) : 0);

        const existingVolIndex = currentVolumes.findIndex((_v, idx) => {
          const meta = existingVolMeta[idx];
          if (!meta) return false;

          // Phiên ngoại có thể dùng lại cùng số chương ở nhiều mục lục.
          if (scope || meta.scope) return scope === meta.scope;

          const isGenericTitle = /^mục\s*lục\s*\d+$/i.test(meta.vNorm) || /^mục\s*lục\s*\d+$/i.test(normalizedPvTitle);
          if (!isGenericTitle && meta.vNorm === normalizedPvTitle && normalizedPvTitle.length > 0) return true;

          // Match by chapter range (e.g. (3372-3398) matches (3372-3398) Fan cuồng bá đạo)
          if (meta.vFrom > 0 && meta.vTo > 0 && pvFrom > 0 && pvTo > 0) {
            if (meta.vFrom === pvFrom && meta.vTo === pvTo) return true;
          }

          // Match by chapter overlap (> 50%)
          if (meta.numSet.size > 0 && Array.isArray(pv.chapters) && pv.chapters.length > 0) {
            let overlap = 0;
            for (const pc of pv.chapters) {
              if (pc.number > 0 && meta.numSet.has(pc.number)) overlap++;
            }
            if (overlap >= Math.min(meta.numSet.size, pv.chapters.length) * 0.5 && overlap > 0) {
              return true;
            }
          }

          return false;
        });

        if (existingVolIndex !== -1) {
          // Trùng Mục lục: Ghi đè các chương con trùng số/tiêu đề và bổ sung chương mới vào Mục lục này
          const existingVol = currentVolumes[existingVolIndex];
          const existingChapterMap = new Map<string | number, Chapter>();

          existingVol.chapters.forEach((c) => {
            if (c.number > 0) existingChapterMap.set(c.number, c);
            const normT = normalizeChapterTitle(c.title);
            if (normT) existingChapterMap.set(normT, c);
          });

          // Cập nhật hoặc thêm mới các chương từ file upload
          const updatedChapters: Chapter[] = [...existingVol.chapters];

          pv.chapters.forEach((newCh, cIdx) => {
            const chapNum = newCh.number || cIdx + 1;
            const normT = normalizeChapterTitle(newCh.title);
            const looseChapter = takeLooseChapter(newCh, chapNum, scope);
            
            const existingChap = existingChapterMap.get(chapNum) || (normT ? existingChapterMap.get(normT) : undefined);

            if (existingChap) {
              // GHI ĐÈ NỘI DUNG CHƯƠNG CON CŨ
              existingChap.title = newCh.title || existingChap.title;
              if (newCh.content) existingChap.content = newCh.content;
              existingChap.wordCount = newCh.wordCount || (newCh.content ? newCh.content.trim().split(/\s+/).length : existingChap.wordCount);
              existingChap.updatedAt = now;
            } else {
              // Thêm chương con mới vào mục lục này
              const id = "chap_" + Date.now() + "_" + vIdx + "_" + cIdx + "_" + Math.random().toString(36).substring(2, 6);
              const createdChap = createImportedChapter(
                newCh, chapNum, { id: existingVol.id, title: pv.title || existingVol.title }, id, now, looseChapter
              );
              updatedChapters.push(createdChap);
              if (chapNum > 0) existingChapterMap.set(chapNum, createdChap);
              if (normT) existingChapterMap.set(normT, createdChap);
            }

            // Ghi nhận chương này thuộc existingVol.id
            if (chapNum > 0) targetVolByChapNum.set(`${scope}\0${chapNum}`, existingVol.id);
            if (normT) targetVolByChapTitle.set(`${scope}\0${normT}`, existingVol.id);
          });

          // Cập nhật tiêu đề Mục lục nếu tiêu đề tải lên có ý nghĩa (ví dụ: "(3078-3100)" hoặc "(3131-3144) Nhiệm vụ đặc thù")
          const isGenericVolTitle = (t: string) => !t || /^mục\s*lục\s*\d+$/i.test(t.trim()) || /^tập\s*\d+$/i.test(t.trim()) || /^volume\s*\d+$/i.test(t.trim());

          if (pv.title && !isGenericVolTitle(pv.title)) {
            existingVol.title = pv.title;
          } else if (!existingVol.title || isGenericVolTitle(existingVol.title)) {
            existingVol.title = pv.title || existingVol.title;
          }
          existingVol.chapters = updatedChapters;
        } else {
          // 2. Mục lục mới (không trùng tên)
          const volumeId = "vol_" + Date.now() + "_" + vIdx + "_" + Math.random().toString(36).substring(2, 5);
          const assignedTitle = pv.title || (pvFrom > 0 && pvTo > 0 ? `(${pvFrom}-${pvTo})` : `Mục lục ${currentVolumes.length + 1}`);
          const newVol: Volume = {
            id: volumeId,
            number: currentVolumes.length + 1,
            title: assignedTitle,
            chapters: pv.chapters.map((ch, cIdx) => {
              const chapNum = ch.number || cIdx + 1;
              const normT = normalizeChapterTitle(ch.title);
              if (chapNum > 0) targetVolByChapNum.set(`${scope}\0${chapNum}`, volumeId);
              if (normT) targetVolByChapTitle.set(`${scope}\0${normT}`, volumeId);
              const id = "chap_" + Date.now() + "_" + vIdx + "_" + cIdx + "_" + Math.random().toString(36).substring(2, 6);
              return createImportedChapter(
                ch, chapNum, { id: volumeId, title: assignedTitle }, id, now, takeLooseChapter(ch, chapNum, scope)
              );
            }),
          };
          currentVolumes.push(newVol);
          const newVNorm = (assignedTitle || "").trim().toLowerCase();
          const newVRange = (assignedTitle || "").match(/[\(\[【]\s*(\d{1,5})\s*[-–—]\s*(\d{1,5})\s*[\)\]】]/);
          const newVFrom = newVRange ? parseInt(newVRange[1], 10) : (newVol.chapters.length > 0 ? Math.min(...newVol.chapters.map(c => c.number).filter(n => n > 0)) : 0);
          const newVTo = newVRange ? parseInt(newVRange[2], 10) : (newVol.chapters.length > 0 ? Math.max(...newVol.chapters.map(c => c.number).filter(n => n > 0)) : 0);
          const newNumSet = new Set(newVol.chapters.map((c) => c.number).filter((n) => n > 0));
          existingVolMeta.push({ vNorm: newVNorm, vFrom: newVFrom, vTo: newVTo, numSet: newNumSet, scope });
        }
      });

      // KHỬ TRÙNG LẬP O(N) 1 LƯỢT DUY NHẤT: Xóa các chương đã được nạp/chuyển sang mục lục khác
      currentVolumes.forEach((vol) => {
        const scope = getChapterVolumeScope(vol.title);
        vol.chapters = vol.chapters.filter((ch) => {
          const chapNum = ch.number;
          const normT = normalizeChapterTitle(ch.title);
          const assignedVolId = (chapNum > 0 ? targetVolByChapNum.get(`${scope}\0${chapNum}`) : undefined)
            ?? (normT ? targetVolByChapTitle.get(`${scope}\0${normT}`) : undefined);
          if (assignedVolId && assignedVolId !== vol.id) {
            return false;
          }
          return true;
        });
      });

      // Loại bỏ các mục lục rỗng (nếu có)
      const nonEmptyVolumes = currentVolumes.filter((v) => v.chapters.length > 0 || !v.id);

      // Chạy qua bộ lọc làm sạch toàn bộ truyện (Deduplicate)
      story.volumes = deduplicateVolumes(nonEmptyVolumes);
      if (ungrouped) {
        ungrouped.chapters = ungrouped.chapters.filter((chapter) => !movedLooseKeys.has(looseKey(chapter)));
        if (ungrouped.chapters.length > 0) story.volumes.push(ungrouped);
      }
    }
    mergeUngroupedChapters(story.volumes, convertParsedVolumes(loose, now));

    // Re-index all volumes sequentially 1..N and sort chapters in each volume
    story.volumes.forEach((vol, idx) => {
      vol.number = idx + 1;
      vol.chapters.sort((a, b) => a.number - b.number);
    });

    story.updatedAt = now;

    onProgress?.(30, "Đang chuẩn hóa mục lục và chuẩn bị lưu máy chủ...");
    await new Promise((r) => setTimeout(r, 20));

    await this.saveStoryToFirestore(story, onProgress);

    // Phát tín hiệu đồng bộ sau khi đã hoàn tất lưu vào Firestore
    this.cacheSavedStory(story);
    onProgress?.(100, "Hoàn tất nạp dữ liệu!");

    return story;
  }

  public async importAsNewStory(
    metadata: CreateStoryDto,
    parsedVolumes: ParsedVolume[],
    onProgress?: (percent: number, msg: string) => void,
    withoutVolumes = false
  ): Promise<Story> {
    onProgress?.(10, "Đang khởi tạo truyện mới...");

    const now = new Date().toISOString();
    const storyId = "story_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7);

    const { grouped, loose } = splitParsedVolumes(parsedVolumes, withoutVolumes);
    const volumes = deduplicateVolumes(convertParsedVolumes(grouped, now));
    mergeUngroupedChapters(volumes, convertParsedVolumes(loose, now));

    const newStory: Story = {
      id: storyId,
      title: metadata.title.trim(),
      hanVietTitle: metadata.hanVietTitle,
      author: metadata.author || "Chưa rõ",
      editor: metadata.editor,
      editorBeta: metadata.editorBeta,
      originalStatus: metadata.originalStatus,
      editStatus: metadata.editStatus,
      coverImage: getCoverImage(metadata.coverImage),
      genres: metadata.genres || ["Huyền Huyễn"],
      status: metadata.status || "Đang ra",
      rating: 5.0,
      ratingCount: 1,
      views: 0,
      favorites: 0,
      description: metadata.description || "Truyện tự động nạp từ tệp văn bản.",
      createdAt: now,
      updatedAt: now,
      volumes,
      isActive: metadata.isActive !== false,
      hot: true,
      featured: false,
    };

    onProgress?.(45, "Đang chuẩn bị lưu truyện mới lên máy chủ...");
    await new Promise((r) => setTimeout(r, 20));
    await this.saveStoryToFirestore(newStory, onProgress);
    this.cacheSavedStory(newStory);
    onProgress?.(100, "Tạo truyện mới và nạp dữ liệu thành công!");

    return newStory;
  }

  public exportStoriesJson(): string {
    return JSON.stringify(this.cachedStories, null, 2);
  }

  public importStoriesJson(jsonString: string): boolean {
    try {
      const parsed = JSON.parse(jsonString);
      if (Array.isArray(parsed)) {
        const sanitized = parsed.map(sanitizeStory).filter(Boolean) as Story[];
        if (sanitized.length > 0) {
          this.cachedStories = sanitized;
          this.broadcastChange();
          for (const s of sanitized) {
            setDoc(doc(db, "stories", s.id), toFirestoreData(s)).catch(console.error);
          }
          return true;
        }
      }
    } catch (e) {
      console.error("Import failed", e);
    }
    return false;
  }
}

export const storyStorage = new StoryStorageService();
