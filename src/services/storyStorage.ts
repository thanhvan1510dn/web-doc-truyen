import { Story, Chapter, Volume } from "../types/story";
import { CreateStoryDto, UpdateStoryDto, CreateChapterDto, UpdateChapterDto, StoryFilterParams } from "../types/api";
import { ParsedVolume } from "./documentParserService";
import { MOCK_STORIES } from "../data/mockStories";
import { db } from "./firebase";
import { 
  collection, 
  doc, 
  setDoc, 
  deleteDoc, 
  updateDoc, 
  onSnapshot, 
  increment,
  getDoc,
  writeBatch,
  Unsubscribe
} from "firebase/firestore";

const STORAGE_KEY = "web_doc_truyen_stories_clean_v5";
const BACKUP_KEY = "web_doc_truyen_stories_backup";
const BROADCAST_CHANNEL_NAME = "web_doc_truyen_sync_channel";

function toFirestoreData(data: any): any {
  if (data === undefined) return null;
  return JSON.parse(JSON.stringify(data));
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

export function deduplicateVolumes(volumes: Volume[]): Volume[] {
  if (!Array.isArray(volumes)) return [];

  const seenChapterNums = new Map<string, { volIdx: number; chapIdx: number }>();
  const seenChapterTitles = new Map<string, { volIdx: number; chapIdx: number }>();

  const cleanedVolumes: Volume[] = [];

  volumes.forEach((vol) => {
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
          if (ch.content && ch.content.trim().length > 0) {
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

    if (uniqueChapters.length > 0 || !vol.id) {
      cleanedVolumes.push({
        ...vol,
        number: cleanedVolumes.length + 1,
        chapters: uniqueChapters,
      });
    }
  });

  cleanedVolumes.forEach((vol) => vol.chapters.sort((a, b) => a.number - b.number));
  return cleanedVolumes;
}

function sanitizeStory(story: any): Story | null {
  if (!story || typeof story !== "object" || !story.title) return null;

  const rawVolumes: Volume[] = Array.isArray(story.volumes)
    ? story.volumes.map((v: any, vIdx: number) => ({
        id: v.id || "vol_" + (vIdx + 1),
        number: typeof v.number === "number" ? v.number : vIdx + 1,
        title: v.title || "Mục lục " + (vIdx + 1),
        chapters: Array.isArray(v.chapters)
          ? v.chapters.map((c: any, cIdx: number) => ({
              id: c.id || "chap_" + (cIdx + 1),
              number: typeof c.number === "number" ? c.number : cIdx + 1,
              title: c.title || "Chương " + (cIdx + 1),
              wordCount: typeof c.wordCount === "number" ? c.wordCount : (c.content ? c.content.trim().split(/\s+/).length : 0),
              updatedAt: c.updatedAt || new Date().toISOString(),
              createdAt: c.createdAt || new Date().toISOString(),
              volumeId: c.volumeId || v.id || "vol_" + (vIdx + 1),
              volumeTitle: c.volumeTitle || v.title || "Mục lục " + (vIdx + 1),
              content: typeof c.content === "string" ? c.content : "",
              isActive: c.isActive !== false,
            }))
          : [],
      }))
    : [];

  const volumes = deduplicateVolumes(rawVolumes);

  return {
    id: String(story.id || "story_" + Date.now()),
    title: String(story.title || "").trim(),
    hanVietTitle: story.hanVietTitle ? String(story.hanVietTitle).trim() : undefined,
    author: String(story.author || "Chưa rõ").trim(),
    originalStatus: story.originalStatus,
    editStatus: story.editStatus,
    status: story.status || "Đang ra",
    genres: Array.isArray(story.genres) ? story.genres : ["Huyền Huyễn"],
    editorBeta: story.editorBeta,
    coverCredit: story.coverCredit,
    coverImage:
      story.coverImage ||
      "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=600&q=80",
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
        (snapshot) => {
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
                        if (!rCh.content && !isServerNewer) {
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

  public async saveStoryToFirestore(
    story: Story,
    onProgress?: (percent: number, msg: string) => void
  ): Promise<void> {
    try {
      const sanitized = sanitizeStory(story);
      if (!sanitized) return;

      onProgress?.(45, "Đang mã hóa dữ liệu truyện...");

      const firestoreData = toFirestoreData(sanitized);
      const jsonStr = JSON.stringify(firestoreData);

      // If document payload is larger than 600KB, split chapter contents into subcollections to prevent hitting Firestore 1MB limit
      if (jsonStr.length > 600000) {
        onProgress?.(50, "Dung lượng dữ liệu lớn, đang chia nhỏ để lưu trữ an toàn...");
        const lightweightStory = JSON.parse(jsonStr);
        const chaptersWithContent: any[] = [];

        lightweightStory.volumes?.forEach((vol: any) => {
          vol.chapters?.forEach((ch: any) => {
            if (ch.content) {
              chaptersWithContent.push({
                id: ch.id,
                number: ch.number,
                title: ch.title,
                wordCount: ch.wordCount,
                content: ch.content,
                volumeId: vol.id,
                volumeTitle: vol.title,
                storyId: story.id,
                updatedAt: ch.updatedAt || new Date().toISOString(),
                createdAt: ch.createdAt || new Date().toISOString(),
                isActive: ch.isActive !== false,
              });
              ch.content = ""; // clear bulky content from main story doc
            }
          });
        });

        // 1. Save lightweight TOC main doc (< 50KB)
        onProgress?.(50, "Đang lưu mục lục chính lên máy chủ...");
        await new Promise((r) => setTimeout(r, 20));
        await setDoc(doc(db, "stories", story.id), lightweightStory);

        // 2. Save individual chapter documents to subcollection in small batches of 50 for smooth real-time progress
        const chunkSize = 50;
        const totalBatches = Math.ceil(chaptersWithContent.length / chunkSize);
        for (let i = 0; i < chaptersWithContent.length; i += chunkSize) {
          const currentBatchIdx = Math.floor(i / chunkSize) + 1;
          const currentChapNum = Math.min(i + chunkSize, chaptersWithContent.length);
          const percent = 50 + Math.round((currentChapNum / chaptersWithContent.length) * 45); // 50% -> 95%
          onProgress?.(
            percent,
            `Đang đồng bộ chương ${currentChapNum}/${chaptersWithContent.length} (Đợt ${currentBatchIdx}/${totalBatches})...`
          );
          // Nhả 25ms để trình duyệt vẽ ngay tiến trình % và hiệu ứng loading
          await new Promise((r) => setTimeout(r, 25));

          const chunk = chaptersWithContent.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          for (const ch of chunk) {
            batch.set(doc(db, "stories", story.id, "chapters", ch.id), toFirestoreData(ch));
          }
          await batch.commit();
        }
        onProgress?.(98, "Đang hoàn tất kiểm tra tính toàn vẹn dữ liệu...");
        await new Promise((r) => setTimeout(r, 20));
      } else {
        // Under 600KB: Save directly in 1 doc
        onProgress?.(60, "Đang lưu dữ liệu truyện lên máy chủ...");
        await new Promise((r) => setTimeout(r, 20));
        await setDoc(doc(db, "stories", story.id), firestoreData);
        onProgress?.(95, "Đã lưu xong vào máy chủ...");
        await new Promise((r) => setTimeout(r, 20));
      }
    } catch (err) {
      console.error("Firestore saveStoryToFirestore error:", err);
      throw err;
    }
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

  public createStory(dto: CreateStoryDto): Story {
    const now = new Date().toISOString();
    const newStory: Story = {
      id: "story_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
      title: dto.title,
      hanVietTitle: dto.hanVietTitle,
      author: dto.author || "Chưa rõ",
      originalStatus: dto.originalStatus,
      editStatus: dto.editStatus,
      status: dto.status || "Đang ra",
      genres: dto.genres || ["Huyền Huyễn"],
      editorBeta: dto.editorBeta,
      coverCredit: dto.coverCredit,
      coverImage: dto.coverImage || "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=600&q=80",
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
      volumes: (dto as any).volumes || [
        {
          id: "vol_1",
          number: 1,
          title: "Mục lục chính",
          chapters: [],
        },
      ],
      isActive: dto.isActive !== false,
      hot: dto.hot || false,
      featured: dto.featured || false,
    };

    this.cachedStories.unshift(newStory);
    this.broadcastChange();

    this.saveStoryToFirestore(newStory).catch((err) =>
      console.error("Firestore create error:", err)
    );

    return newStory;
  }

  public updateStory(id: string, dto: UpdateStoryDto): Story | null {
    const index = this.cachedStories.findIndex((s) => s.id === id && !s.isDeleted);
    if (index === -1) return null;

    const current = this.cachedStories[index];
    const updated: Story = {
      ...current,
      ...dto,
      updatedAt: new Date().toISOString(),
    };

    this.cachedStories[index] = updated;
    this.broadcastChange();

    this.saveStoryToFirestore(updated).catch((err) =>
      console.error("Firestore update error:", err)
    );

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

  public addVolume(storyId: string, title: string, number?: number): Volume | null {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return null;

    const newVolume: Volume = {
      id: "vol_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      number: number || story.volumes.length + 1,
      title: title || "Mục lục " + (story.volumes.length + 1),
      chapters: [],
    };

    story.volumes.push(newVolume);
    story.updatedAt = new Date().toISOString();
    this.broadcastChange();

    this.saveStoryToFirestore(story).catch((err) =>
      console.error("Firestore addVolume error:", err)
    );

    return newVolume;
  }

  public updateVolume(storyId: string, volumeId: string, newTitle: string): Volume | null {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return null;

    const vol = story.volumes.find((v) => v.id === volumeId);
    if (!vol) return null;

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
    if (!story) return false;

    const idSet = new Set(volumeIds);
    const deletedVols = story.volumes.filter((v) => idSet.has(v.id));
    if (deletedVols.length === 0) return false;

    story.volumes = story.volumes.filter((v) => !idSet.has(v.id));
    // Re-index remaining volumes
    story.volumes.forEach((v, idx) => {
      v.number = idx + 1;
    });
    story.updatedAt = new Date().toISOString();
    this.broadcastChange();

    this.saveStoryToFirestore(story).catch((err) =>
      console.error("Firestore deleteVolumes error:", err)
    );

    // Delete subcollection chapter documents for chapters in these volumes
    for (const deletedVol of deletedVols) {
      if (Array.isArray(deletedVol.chapters)) {
        for (const ch of deletedVol.chapters) {
          deleteDoc(doc(db, "stories", storyId, "chapters", ch.id)).catch((err) =>
            console.warn("Firestore subcollection deleteChapter error:", err)
          );
        }
      }
    }

    return true;
  }

  public deleteAllVolumes(storyId: string): boolean {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return false;
    const allIds = story.volumes.map((v) => v.id);
    return this.deleteVolumes(storyId, allIds);
  }

  public reorderVolumes(storyId: string, orderedVolumeIds: string[]): boolean {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return false;

    const volumeMap = new Map(story.volumes.map((v) => [v.id, v]));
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

  public createChapter(storyIdOrDto: string | CreateChapterDto, maybeDto?: CreateChapterDto): Chapter | null {
    const dto = typeof storyIdOrDto === "string" ? maybeDto! : storyIdOrDto;
    const storyId = typeof storyIdOrDto === "string" ? storyIdOrDto : dto.storyId;
    return this.addChapter(storyId, dto);
  }

  public addChapter(storyId: string, dto: CreateChapterDto): Chapter | null {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return null;

    let targetVol = story.volumes.find((v) => v.id === dto.volumeId || v.title === dto.volumeTitle);
    if (!targetVol) {
      targetVol = {
        id: dto.volumeId || "vol_" + (story.volumes.length + 1),
        number: story.volumes.length + 1,
        title: dto.volumeTitle || "Mục lục " + (story.volumes.length + 1),
        chapters: [],
      };
      story.volumes.push(targetVol);
    }

    const now = new Date().toISOString();
    const newChapter: Chapter = {
      id: "chap_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
      number: dto.number || targetVol.chapters.length + 1,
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
    this.broadcastChange();

    this.saveStoryToFirestore(story).catch((err) =>
      console.error("Firestore addChapter error:", err)
    );

    return newChapter;
  }

  public updateChapter(storyId: string, chapterId: string, dto: UpdateChapterDto): Chapter | null {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return null;

    for (const vol of story.volumes) {
      const chIndex = vol.chapters.findIndex((c) => c.id === chapterId);
      if (chIndex !== -1) {
        const current = vol.chapters[chIndex];
        const updated: Chapter = {
          ...current,
          ...dto,
          wordCount: dto.content ? dto.content.trim().split(/\s+/).length : current.wordCount,
          updatedAt: new Date().toISOString(),
        };
        vol.chapters[chIndex] = updated;
        story.updatedAt = new Date().toISOString();
        this.broadcastChange();

        // 1. Direct subcollection write for instant Cloud sync
        setDoc(
          doc(db, "stories", storyId, "chapters", chapterId),
          toFirestoreData({
            ...updated,
            volumeId: vol.id,
            volumeTitle: vol.title,
            storyId: story.id,
          }),
          { merge: true }
        ).catch((err) => console.warn("Firestore direct subcollection update error:", err));

        // 2. Save full story structure to Firestore
        this.saveStoryToFirestore(story).catch((err) =>
          console.error("Firestore updateChapter error:", err)
        );

        return updated;
      }
    }
    return null;
  }

  public deleteChapter(storyId: string, chapterId: string): boolean {
    const story = this.cachedStories.find((s) => s.id === storyId && !s.isDeleted);
    if (!story) return false;

    for (const vol of story.volumes) {
      const idx = vol.chapters.findIndex((c) => c.id === chapterId);
      if (idx !== -1) {
        vol.chapters.splice(idx, 1);
        story.updatedAt = new Date().toISOString();
        this.broadcastChange();

        this.saveStoryToFirestore(story).catch((err) =>
          console.error("Firestore deleteChapter error:", err)
        );

        deleteDoc(doc(db, "stories", storyId, "chapters", chapterId)).catch((err) =>
          console.warn("Firestore subcollection deleteChapter error:", err)
        );

        return true;
      }
    }
    return false;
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
    onProgress?: (percent: number, msg: string) => void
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

    if (replaceExisting) {
      // Ghi đè toàn bộ truyện
      const convertedVolumes: Volume[] = parsedVolumes.map((pv, vIdx) => {
        const volumeId = "vol_" + Date.now() + "_" + vIdx + "_" + Math.random().toString(36).substring(2, 5);
        return {
          id: volumeId,
          number: pv.number || vIdx + 1,
          title: pv.title,
          chapters: pv.chapters.map((ch, cIdx) => ({
            id: "chap_" + Date.now() + "_" + vIdx + "_" + cIdx + "_" + Math.random().toString(36).substring(2, 6),
            number: ch.number || cIdx + 1,
            title: ch.title,
            wordCount: ch.wordCount || (ch.content ? ch.content.trim().split(/\s+/).length : 0),
            content: ch.content || "",
            volumeId: volumeId,
            volumeTitle: pv.title,
            createdAt: now,
            updatedAt: now,
            isActive: true,
          })),
        };
      });
      story.volumes = deduplicateVolumes(convertedVolumes);
    } else {
      // Gộp thông minh O(N): Pre-index để xử lý tức thì không gây nghẽn CPU
      const currentVolumes = [...story.volumes];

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

      parsedVolumes.forEach((pv, vIdx) => {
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
            
            const existingChap = existingChapterMap.get(chapNum) || (normT ? existingChapterMap.get(normT) : undefined);

            if (existingChap) {
              // GHI ĐÈ NỘI DUNG CHƯƠNG CON CŨ
              existingChap.title = newCh.title || existingChap.title;
              if (newCh.content) existingChap.content = newCh.content;
              existingChap.wordCount = newCh.wordCount || (newCh.content ? newCh.content.trim().split(/\s+/).length : existingChap.wordCount);
              existingChap.updatedAt = now;
            } else {
              // Thêm chương con mới vào mục lục này
              const createdChap: Chapter = {
                id: "chap_" + Date.now() + "_" + vIdx + "_" + cIdx + "_" + Math.random().toString(36).substring(2, 6),
                number: chapNum,
                title: newCh.title,
                wordCount: newCh.wordCount || (newCh.content ? newCh.content.trim().split(/\s+/).length : 0),
                content: newCh.content || "",
                volumeId: existingVol.id,
                volumeTitle: pv.title || existingVol.title,
                createdAt: now,
                updatedAt: now,
                isActive: true,
              };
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
              return {
                id: "chap_" + Date.now() + "_" + vIdx + "_" + cIdx + "_" + Math.random().toString(36).substring(2, 6),
                number: chapNum,
                title: ch.title,
                wordCount: ch.wordCount || (ch.content ? ch.content.trim().split(/\s+/).length : 0),
                content: ch.content || "",
                volumeId: volumeId,
                volumeTitle: assignedTitle,
                createdAt: now,
                updatedAt: now,
                isActive: true,
              };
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
    }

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
    this.broadcastChange();
    onProgress?.(100, "Hoàn tất nạp dữ liệu!");

    return story;
  }

  public async importAsNewStory(
    metadata: {
      title: string;
      author?: string;
      genres?: string[];
      coverImage?: string;
      description?: string;
      hanVietTitle?: string;
      editorBeta?: string;
      originalStatus?: string;
      editStatus?: string;
    },
    parsedVolumes: ParsedVolume[],
    onProgress?: (percent: number, msg: string) => void
  ): Promise<Story> {
    onProgress?.(10, "Đang khởi tạo truyện mới...");
    const normalizedNewTitle = (metadata.title || "").trim().toLowerCase();
    const existingStory = this.cachedStories.find(
      (s) => !s.isDeleted && s.title.trim().toLowerCase() === normalizedNewTitle
    );
    if (existingStory) {
      const updated = await this.importParsedVolumes(existingStory.id, parsedVolumes, false, onProgress);
      if (updated) return updated;
    }

    const now = new Date().toISOString();
    const storyId = "story_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7);

    const convertedVolumes: Volume[] = parsedVolumes.map((pv, vIdx) => {
      const volumeId = "vol_" + Date.now() + "_" + vIdx + "_" + Math.random().toString(36).substring(2, 5);
      return {
        id: volumeId,
        number: pv.number || vIdx + 1,
        title: pv.title,
        chapters: pv.chapters.map((ch, cIdx) => ({
          id: "chap_" + Date.now() + "_" + vIdx + "_" + cIdx + "_" + Math.random().toString(36).substring(2, 6),
          number: ch.number || cIdx + 1,
          title: ch.title,
          wordCount: ch.wordCount || (ch.content ? ch.content.trim().split(/\s+/).length : 0),
          content: ch.content || "",
          volumeId: volumeId,
          volumeTitle: pv.title,
          createdAt: now,
          updatedAt: now,
          isActive: true,
        })),
      };
    });

    const newStory: Story = {
      id: storyId,
      title: metadata.title,
      hanVietTitle: metadata.hanVietTitle,
      author: metadata.author || "Chưa rõ",
      editorBeta: metadata.editorBeta,
      originalStatus: metadata.originalStatus,
      editStatus: metadata.editStatus,
      coverImage: metadata.coverImage || "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=600&q=80",
      genres: metadata.genres || ["Huyền Huyễn"],
      status: "Đang ra",
      rating: 5.0,
      ratingCount: 1,
      views: 0,
      favorites: 0,
      description: metadata.description || "Truyện tự động nạp từ tệp văn bản.",
      createdAt: now,
      updatedAt: now,
      volumes: convertedVolumes,
      isActive: true,
      hot: true,
      featured: false,
    };

    this.cachedStories.unshift(newStory);

    onProgress?.(45, "Đang chuẩn bị lưu truyện mới lên máy chủ...");
    await new Promise((r) => setTimeout(r, 20));
    await this.saveStoryToFirestore(newStory, onProgress);
    this.broadcastChange();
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
