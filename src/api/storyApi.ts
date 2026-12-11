import { ApiResponse, CreateChapterDto, CreateStoryDto, StoryFilterParams, UpdateChapterDto, UpdateStoryDto } from "../types/api";
import { Chapter, Story, Volume } from "../types/story";
import { chapterContext, decryptChapterContent } from "../services/readingProtection";
import { storyStorage } from "../services/storyStorage";

/**
 * Story API client module
 * Connects both User Web and Admin Web to story data
 */
export const storyApi = {
  /**
   * Fetch list of stories with filtering, searching, and sorting
   * User Web: passes default { includeInactive: false }
   * Admin Web: passes { includeInactive: true }
   */
  async getStories(params: StoryFilterParams = {}): Promise<ApiResponse<Story[]>> {
    try {
            const data = storyStorage.getStories(params);
      return {
        success: true,
        data,
        meta: { total: data.length },
      };
    } catch (error: any) {
      return {
        success: false,
        data: [],
        error: error.message || "Failed to fetch stories",
      };
    }
  },

  /**
   * Fetch single story details with all volumes and chapters
   */
  async getStoryById(id: string, includeInactive = false): Promise<ApiResponse<Story | null>> {
    try {
      const data = storyStorage.getStoryById(id, includeInactive);
      if (!data) {
        return {
          success: false,
          data: null,
          error: "Story not found or inactive",
        };
      }
      return {
        success: true,
        data,
      };
    } catch (error: any) {
      return {
        success: false,
        data: null,
        error: error.message || "Failed to fetch story",
      };
    }
  },

  /**
   * Fetch single chapter content
   */
  async getChapter(storyId: string, chapterId: string, includeInactive = false): Promise<ApiResponse<Chapter | null>> {
    try {
      const story = storyStorage.getStoryById(storyId, includeInactive);
      if (!story) {
        return { success: false, data: null, error: "Story not found" };
      }

      if (story.readingChange) throw new Error("Mật khẩu truyện đang được cập nhật.");
      const index = story.volumes.flatMap((volume) => volume.chapters).find((chapter) => chapter.id === chapterId);
      if (!index || (!includeInactive && index.isActive === false)) {
        return { success: false, data: null, error: "Không tìm thấy chương." };
      }
      const chapter = await storyStorage.getChapter(storyId, chapterId, includeInactive);
      if (!chapter) return { success: false, data: null, error: "Không tìm thấy chương." };
      const content = chapter.content ? await decryptChapterContent(
        chapter.content, chapterContext(storyId, chapterId), story.readingLock, index.readingLock
      ) : "";
      return { success: true, data: { ...chapter, content } };
    } catch (error: any) {
      return { success: false, data: null, error: error.message || "Failed to fetch chapter" };
    }
  },

  /**
   * [Admin] Create a new story
   */
  async createStory(dto: CreateStoryDto): Promise<ApiResponse<Story>> {
    try {
      if (!dto.title || !dto.title.trim()) {
        return { success: false, data: null as any, error: "Tiêu đề truyện không được để trống" };
      }
      const newStory = await storyStorage.createStory(dto);
      return {
        success: true,
        data: newStory,
        message: "Tạo truyện mới thành công",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to create story",
      };
    }
  },

  /**
   * [Admin] Update story information
   */
  async updateStory(id: string, dto: UpdateStoryDto): Promise<ApiResponse<Story>> {
    try {
      const updated = await storyStorage.updateStory(id, dto);
      if (!updated) return { success: false, data: null as any, error: "Không tìm thấy truyện cần cập nhật" };
      return {
        success: true,
        data: updated,
        message: "Cập nhật thông tin truyện thành công",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to update story",
      };
    }
  },

  /**
   * [Admin] Toggle story active/inactive status
   */
  async toggleStoryStatus(id: string): Promise<ApiResponse<Story>> {
    try {
      const updated = storyStorage.toggleStoryActive(id);
      return {
        success: true,
        data: updated as Story,
        message: updated?.isActive ? "Đã kích hoạt hiển thị truyện" : "Đã tạm ẩn truyện khỏi người đọc",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to toggle story status",
      };
    }
  },

  /**
   * [Admin] Delete story (soft or permanent)
   */
  async deleteStory(id: string, permanent = false): Promise<ApiResponse<boolean>> {
    try {
      const success = storyStorage.deleteStory(id, permanent);
      return {
        success,
        data: success,
        message: success ? "Đã xoá truyện thành công" : "Không tìm thấy truyện cần xoá",
      };
    } catch (error: any) {
      return {
        success: false,
        data: false,
        error: error.message || "Failed to delete story",
      };
    }
  },

  /**
   * [Admin] Restore soft-deleted story
   */
  async restoreStory(id: string): Promise<ApiResponse<Story>> {
    try {
      const restored = storyStorage.restoreStory(id);
      return {
        success: true,
        data: restored as Story,
        message: "Đã khôi phục truyện thành công",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to restore story",
      };
    }
  },

  /**
   * [Admin] Add volume to a story
   */
  async addVolume(storyId: string, title: string): Promise<ApiResponse<Volume>> {
    try {
      const vol = await storyStorage.addVolume(storyId, title);
      return {
        success: true,
        data: vol as Volume,
        message: "Tạo quyển mới thành công",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to add volume",
      };
    }
  },

  /**
   * [Admin] Upload / Create a new chapter
   */
  async createChapter(dto: CreateChapterDto): Promise<ApiResponse<Chapter>> {
    try {
      if (!dto.storyId) {
        return { success: false, data: null as any, error: "Vui lòng chọn truyện" };
      }
      if (!dto.content || !dto.content.trim()) {
        return { success: false, data: null as any, error: "Nội dung chương không được để trống" };
      }
      const newChapter = await storyStorage.createChapter(dto);
      if (!newChapter) return { success: false, data: null as any, error: "Không tìm thấy truyện để đăng chương" };
      return {
        success: true,
        data: newChapter,
        message: "Đăng chương mới thành công",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to create chapter",
      };
    }
  },

  /**
   * [Admin] Update chapter content
   */
  async updateChapter(storyId: string, chapterId: string, dto: UpdateChapterDto): Promise<ApiResponse<Chapter>> {
    try {
      const updated = await storyStorage.updateChapter(storyId, chapterId, dto);
      if (!updated) return { success: false, data: null as any, error: "Không tìm thấy chương." };
      return {
        success: true,
        data: (updated as Chapter),
        message: "Cập nhật chương thành công",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to update chapter",
      };
    }
  },

  /**
   * [Admin] Update volume title
   */
  async updateVolume(storyId: string, volumeId: string, newTitle: string): Promise<ApiResponse<Volume>> {
    try {
      const updated = storyStorage.updateVolume(storyId, volumeId, newTitle);
      return {
        success: !!updated,
        data: updated as Volume,
        message: updated ? "Đã đổi tên mục lục thành công" : "Không tìm thấy mục lục",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to update volume",
      };
    }
  },


  async ungroupVolumes(storyId: string, volumeIds: string[]): Promise<ApiResponse<boolean>> {
    try {
      const success = await storyStorage.ungroupVolumes(storyId, volumeIds);
      return { success, data: success, error: success ? undefined : "Không tìm thấy mục lục" };
    } catch (error: any) {
      return { success: false, data: false, error: error.message || "Không thể bỏ mục lục" };
    }
  },

  /**
   * [Admin] Delete an entire volume and all its chapters
   */
  async deleteVolume(storyId: string, volumeId: string): Promise<ApiResponse<boolean>> {
    try {
      const ok = storyStorage.deleteVolume(storyId, volumeId);
      return {
        success: ok,
        data: ok,
        message: ok ? "Đã xóa toàn bộ mục lục thành công" : "Không tìm thấy mục lục cần xóa",
      };
    } catch (error: any) {
      return {
        success: false,
        data: false,
        error: error.message || "Failed to delete volume",
      };
    }
  },

  /**
   * [Admin] Delete multiple volumes and all their chapters
   */
  async deleteVolumes(storyId: string, volumeIds: string[]): Promise<ApiResponse<boolean>> {
    try {
      const ok = storyStorage.deleteVolumes(storyId, volumeIds);
      return {
        success: ok,
        data: ok,
        message: ok ? "Đã xóa các mục lục đã chọn thành công" : "Không tìm thấy mục lục cần xóa",
      };
    } catch (error: any) {
      return {
        success: false,
        data: false,
        error: error.message || "Failed to delete volumes",
      };
    }
  },

  /**
   * [Admin] Delete all volumes of a story
   */
  async deleteAllVolumes(storyId: string): Promise<ApiResponse<boolean>> {
    try {
      const ok = storyStorage.deleteAllVolumes(storyId);
      return {
        success: ok,
        data: ok,
        message: ok ? "Đã xóa tất cả mục lục thành công" : "Không tìm thấy mục lục cần xóa",
      };
    } catch (error: any) {
      return {
        success: false,
        data: false,
        error: error.message || "Failed to delete all volumes",
      };
    }
  },

  /**
   * [Admin] Reorder volumes
   */
  async reorderVolumes(storyId: string, orderedVolumeIds: string[]): Promise<ApiResponse<boolean>> {
    try {
      const ok = storyStorage.reorderVolumes(storyId, orderedVolumeIds);
      return {
        success: ok,
        data: ok,
        message: ok ? "Đã cập nhật thứ tự mục lục" : "Không thể đổi thứ tự mục lục",
      };
    } catch (error: any) {
      return {
        success: false,
        data: false,
        error: error.message || "Failed to reorder volumes",
      };
    }
  },

  /**
   * [Admin] Reorder chapters within a volume
   */
  async reorderChapters(storyId: string, volumeId: string, orderedChapterIds: string[]): Promise<ApiResponse<boolean>> {
    try {
      const ok = storyStorage.reorderChapters(storyId, volumeId, orderedChapterIds);
      return {
        success: ok,
        data: ok,
        message: ok ? "Đã cập nhật thứ tự chương" : "Không thể đổi thứ tự chương",
      };
    } catch (error: any) {
      return {
        success: false,
        data: false,
        error: error.message || "Failed to reorder chapters",
      };
    }
  },

  /**
   * [Admin] Toggle chapter active/inactive
   */
  async toggleChapterStatus(storyId: string, chapterId: string): Promise<ApiResponse<Chapter>> {
    try {
      const updated = storyStorage.toggleChapterActive(storyId, chapterId);
      return {
        success: true,
        data: updated as Chapter,
        message: updated?.isActive ? "Đã hiển thị chương" : "Đã tạm ẩn chương",
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to toggle chapter status",
      };
    }
  },

  /**
   * [Admin] Delete chapter
   */
  async deleteChapter(storyId: string, chapterId: string): Promise<ApiResponse<boolean>> {
    try {
      const success = (await storyStorage.deleteChapters(storyId, [chapterId])) > 0;
      return {
        success,
        data: success,
        message: success ? "Đã xoá chương thành công" : "Không tìm thấy chương cần xoá",
      };
    } catch (error: any) {
      return {
        success: false,
        data: false,
        error: error.message || "Failed to delete chapter",
      };
    }
  },

  async deleteChapters(storyId: string, chapterIds: string[]): Promise<ApiResponse<number>> {
    try {
      const deleted = await storyStorage.deleteChapters(storyId, chapterIds);
      return { success: true, data: deleted };
    } catch (error) {
      return {
        success: false,
        data: 0,
        error: error instanceof Error ? error.message : "Không thể xoá các chương",
      };
    }
  },

  /**
   * Subscribe to real-time story data changes across tabs
   */
    /**
   * [Admin] Import full parsed volumes & chapters from PDF / Word / TXT
   */
  async importParsedVolumes(
    storyId: string,
    parsedVolumes: any[],
    replaceExisting = false,
    onProgress?: (percent: number, msg: string) => void,
    withoutVolumes = false
  ): Promise<ApiResponse<Story>> {
    try {
      const story = await storyStorage.importParsedVolumes(storyId, parsedVolumes, replaceExisting, onProgress, withoutVolumes);
      if (!story) {
        return {
          success: false,
          data: null as any,
          error: "Không tìm thấy truyện đích để nạp chương",
        };
      }
      return {
        success: true,
        data: story,
        message: `Đã nhập thành công ${parsedVolumes.length} mục lục và toàn bộ các chương!`,
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to import volumes",
      };
    }
  },

  /**
   * [Admin] Create new story and import all parsed volumes from file
   */
  async importAsNewStory(
    dto: CreateStoryDto,
    parsedVolumes: any[],
    onProgress?: (percent: number, msg: string) => void,
    withoutVolumes = false
  ): Promise<ApiResponse<Story>> {
    try {
      const story = await storyStorage.importAsNewStory(dto, parsedVolumes, onProgress, withoutVolumes);
      return {
        success: true,
        data: story,
        message: `Đã tạo truyện mới và nhập thành công ${parsedVolumes.length} mục lục!`,
      };
    } catch (error: any) {
      return {
        success: false,
        data: null as any,
        error: error.message || "Failed to create story and import",
      };
    }
  },

  subscribe(callback: () => void): () => void {
    return storyStorage.subscribe(callback);
  },
};
