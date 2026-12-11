import React, { useState, useEffect } from "react";
import { 
  Edit, Trash2, X, Plus, Minus,
  BookOpen, ExternalLink, AlertTriangle, RefreshCw,
  GripVertical, ChevronUp, ChevronDown, Check, FolderPlus, LockKeyhole
} from "lucide-react";
import { Chapter, Story, Volume, UNGROUPED_CHAPTERS_ID } from "../../types/story";
import { storyApi } from "../../api";
import { useToast } from "../common/Toast";
import { AdminPDFUploadStudio } from "./AdminPDFUploadStudio";
import { AdminChapterUploadView } from "./AdminChapterUploadView";
import { AdminStoryModal } from "./AdminStoryModal";
import { AdminReadingLockModal } from "./AdminReadingLockModal";
import { hasReadingKey } from "../../services/readingProtection";

interface AdminStoryDetailViewProps {
  storyId: string;
  initialTab?: "chapters" | "pdf-upload" | "manual-upload";
  onBack: () => void;
  onReadChapterOnWeb?: (storyId: string, chapterId: string) => void;
  onOpenStory: (storyId: string) => void;
}

export const AdminStoryDetailView: React.FC<AdminStoryDetailViewProps> = ({
  storyId,
  initialTab = "chapters",
  onBack,
  onReadChapterOnWeb,
  onOpenStory,
}) => {
  const toast = useToast();
  const [story, setStory] = useState<Story | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeSubTab, setActiveSubTab] = useState<"chapters" | "pdf-upload" | "manual-upload" | "info">(initialTab);
  const [expandedVolIds, setExpandedVolIds] = useState<Record<string, boolean>>({});

  // Reorder & Drag Drop states for Volumes (Mục lục)
  const [draggedVolIdx, setDraggedVolIdx] = useState<number | null>(null);
  const [dragOverVolIdx, setDragOverVolIdx] = useState<number | null>(null);

  // Reorder & Drag Drop states for Chapters
  const [draggedChap, setDraggedChap] = useState<{ volId: string; chapIdx: number } | null>(null);
  const [dragOverChap, setDragOverChap] = useState<{ volId: string; chapIdx: number } | null>(null);

  // Edit / Add Volume inline
  const [editingVolId, setEditingVolId] = useState<string | null>(null);
  const [editingVolTitle, setEditingVolTitle] = useState("");
  const [isAddingVol, setIsAddingVol] = useState(false);
  const [newVolTitle, setNewVolTitle] = useState("");

  // Edit Story Modal state
  const [isEditStoryModalOpen, setIsEditStoryModalOpen] = useState(false);
  const [lockTarget, setLockTarget] = useState<{ chapterId?: string } | null>(null);
  const lockChapter = lockTarget?.chapterId
    ? story?.volumes.flatMap((volume) => volume.chapters).find((chapter) => chapter.id === lockTarget.chapterId)
    : undefined;

  // Edit Chapter Modal state
  const [editingChapter, setEditingChapter] = useState<Chapter | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNumber, setEditNumber] = useState(1);
  const [editContent, setEditContent] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [savingChapter, setSavingChapter] = useState(false);
  const [isLoadingChapterContent, setIsLoadingChapterContent] = useState(false);

  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<string>>(new Set());
  const [bulkSelectionMode, setBulkSelectionMode] = useState<"volumes" | "chapters">("volumes");
  const [deleteChapterTarget, setDeleteChapterTarget] = useState<{ ids: string[]; title?: string; all?: boolean } | null>(null);
  const [isDeletingChapters, setIsDeletingChapters] = useState(false);

  // Delete Volume Target
  const [deleteVolumeTarget, setDeleteVolumeTarget] = useState<Volume | null>(null);

  // Bulk Volume Selection & Delete states
  const [selectedVolIds, setSelectedVolIds] = useState<Set<string>>(new Set());
  const [showDeleteBulkModal, setShowDeleteBulkModal] = useState(false);
  const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);
  const [isDeletingBulk, setIsDeletingBulk] = useState(false);
  const namedVolumes = story?.volumes.filter((vol) => vol.id !== UNGROUPED_CHAPTERS_ID) || [];
  const volumeIds = namedVolumes.map((volume) => volume.id);
  const chapterIds = story?.volumes.flatMap((volume) => volume.chapters.map((chapter) => chapter.id)) || [];
  const looseChapterIds = new Set(
    story?.volumes.find((volume) => volume.id === UNGROUPED_CHAPTERS_ID)?.chapters.map((chapter) => chapter.id)
  );
  const currentSelection = chapterIds.filter((id) => selectedChapterIds.has(id));
  const currentVolumeSelection = volumeIds.filter((id) => selectedVolIds.has(id));
  const selectingChapters = chapterIds.length > 0 && (volumeIds.length === 0 || bulkSelectionMode === "chapters");
  const bulkIds = selectingChapters ? chapterIds : volumeIds;
  const selectedBulkIds = selectingChapters ? currentSelection : currentVolumeSelection;
  const allBulkSelected = bulkIds.length > 0 && selectedBulkIds.length === bulkIds.length;
  const bulkItemLabel = selectingChapters ? "chương" : "mục lục";
  const bulkDeleteLabel = selectedBulkIds.length > 0
    ? `Xoá ${selectedBulkIds.length} ${bulkItemLabel} đã chọn`
    : selectingChapters ? "Xoá toàn bộ chương của truyện" : "Xoá tất cả mục lục";
  const looseDeleteCount = deleteChapterTarget?.ids.filter((id) => looseChapterIds.has(id)).length ?? 0;

  const loadStory = async (showLoading = true) => {
    if (showLoading) setLoading(true);
    const res = await storyApi.getStoryById(storyId, true);
    setStory(res.success ? res.data : null);
    if (showLoading) setLoading(false);
  };

  useEffect(() => {
    setBulkSelectionMode("volumes");
    setSelectedChapterIds(new Set());
    setSelectedVolIds(new Set());
    loadStory();
    const unsub = storyApi.subscribe(() => {
      // Silent background refresh to avoid unmounting active upload studio
      loadStory(false);
    });
    return () => unsub();
  }, [storyId]);

  const toggleVolCollapse = (volId: string) => {
    setExpandedVolIds((prev) => ({
      ...prev,
      [volId]: !(prev[volId] ?? volId === UNGROUPED_CHAPTERS_ID),
    }));
  };

  const handleToggleChapterStatus = async (chapter: Chapter) => {
    const res = await storyApi.toggleChapterStatus(storyId, chapter.id);
    if (res.success) {
      toast.success(
        res.data.isActive
          ? "Đã kích hoạt hiển thị " + chapter.title
          : "Đã tạm ẩn " + chapter.title
      );
      loadStory();
    }
  };

  const handleOpenEditChapter = async (chapter: Chapter) => {
    if (story?.readingChange) {
      setLockTarget({});
      return;
    }
    if (!hasReadingKey(story?.readingLock) || !hasReadingKey(chapter.readingLock)) {
      setLockTarget({ chapterId: chapter.id });
      return;
    }
    setEditingChapter(chapter);
    setEditTitle(chapter.title);
    setEditNumber(chapter.number);
    setEditContent(story?.readingLock || chapter.readingLock ? "" : chapter.content || "");
    setEditActive(chapter.isActive !== false);

    // Luôn tải bản mới nhất từ Cloud để tránh hiển thị nội dung cũ
    setIsLoadingChapterContent(true);
    storyApi.getChapter(storyId, chapter.id, true).then((res) => {
      if (res.success && res.data?.content) {
        setEditContent(res.data.content);
      } else if (!res.success) {
        toast.error(res.error || "Không thể tải nội dung chương.");
      }
    }).catch((err) => {
      console.error("Error fetching full chapter content:", err);
    }).finally(() => {
      setIsLoadingChapterContent(false);
    });
  };

  const handleSaveChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingChapter) return;

    setSavingChapter(true);
    const res = await storyApi.updateChapter(storyId, editingChapter.id, {
      title: editTitle,
      number: editNumber,
      content: editContent,
      isActive: editActive,
    });
    setSavingChapter(false);

    if (res.success) {
      toast.success("Cập nhật chương thành công!");
      setEditingChapter(null);
      loadStory();
    } else {
      toast.error(res.error || "Không thể cập nhật chương");
    }
  };

  const toggleSelectChapter = (chapterId: string) => {
    setSelectedChapterIds((previous) => {
      const next = new Set(previous);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
  };

  const handleDeleteChapters = async () => {
    if (!deleteChapterTarget || isDeletingChapters) return;
    setIsDeletingChapters(true);
    try {
      const target = deleteChapterTarget;
      const result = await storyApi.deleteChapters(storyId, target.ids);
      setDeleteChapterTarget(null);
      if (!result.success) {
        toast.error(result.error || "Không thể xoá chương");
      } else if (result.data > 0) {
        toast.success(`Đã xoá ${result.data} chương`);
      } else {
        toast.info("Các chương đã chọn không còn trong truyện");
      }
      await loadStory(false);
      if (result.success) {
        setSelectedChapterIds((previous) => {
          const next = new Set(previous);
          target.ids.forEach((id) => next.delete(id));
          return next;
        });
      }
    } finally {
      setIsDeletingChapters(false);
    }
  };

  const handleDeleteVolume = async () => {
    if (!deleteVolumeTarget) return;
    const res = await storyApi.deleteVolume(storyId, deleteVolumeTarget.id);
    if (res.success) {
      toast.success("Đã xoá mục lục " + (deleteVolumeTarget.title || ""));
      setDeleteVolumeTarget(null);
      loadStory();
    } else {
      toast.error(res.error || "Không thể xoá mục lục");
    }
  };

  const toggleSelectVolume = (volumeId: string) => {
    setSelectedVolIds((prev) => {
      const next = new Set(prev);
      if (next.has(volumeId)) {
        next.delete(volumeId);
      } else {
        next.add(volumeId);
      }
      return next;
    });
  };

  const toggleBulkSelectionMode = () => {
    setBulkSelectionMode(selectingChapters ? "volumes" : "chapters");
    setSelectedChapterIds(new Set());
    setSelectedVolIds(new Set());
  };

  const toggleSelectAllBulk = () => {
    const setSelection = selectingChapters ? setSelectedChapterIds : setSelectedVolIds;
    setSelection(new Set(allBulkSelected ? [] : bulkIds));
  };

  const openBulkDelete = () => {
    if (selectingChapters) {
      const ids = currentSelection.length > 0 ? currentSelection : chapterIds;
      setDeleteChapterTarget({ ids, all: ids.length === chapterIds.length });
    } else if (currentVolumeSelection.length > 0) {
      setShowDeleteBulkModal(true);
    } else {
      setShowDeleteAllModal(true);
    }
  };

  const handleUngroupVolumes = async (volumeIds: string[]) => {
    setIsDeletingBulk(true);
    try {
      const result = await storyApi.ungroupVolumes(storyId, volumeIds);
      if (!result.success) {
        toast.error(result.error || "Không thể bỏ mục lục");
        return;
      }
      setDeleteVolumeTarget(null);
      setShowDeleteBulkModal(false);
      setShowDeleteAllModal(false);
      setSelectedVolIds(new Set());
      setExpandedVolIds((previous) => ({ ...previous, [UNGROUPED_CHAPTERS_ID]: true }));
      toast.success("Đã bỏ mục lục và giữ lại các chương");
      await loadStory(false);
    } finally {
      setIsDeletingBulk(false);
    }
  };

  const handleDeleteSelectedVolumes = async () => {
    if (!story || currentVolumeSelection.length === 0) return;
    setIsDeletingBulk(true);
    try {
      const count = currentVolumeSelection.length;
      const res = await storyApi.deleteVolumes(storyId, currentVolumeSelection);
      if (res.success) {
        toast.success(`Đã xoá thành công ${count} mục lục`);
        setSelectedVolIds(new Set());
        setShowDeleteBulkModal(false);
        loadStory();
      } else {
        toast.error(res.error || "Không thể xoá các mục lục đã chọn");
      }
    } catch (err: any) {
      toast.error(err.message || "Lỗi khi xoá mục lục");
    } finally {
      setIsDeletingBulk(false);
    }
  };

  const handleDeleteAllVolumes = async () => {
    if (!story || namedVolumes.length === 0) return;
    setIsDeletingBulk(true);
    try {
      const count = namedVolumes.length;
      const res = await storyApi.deleteAllVolumes(storyId);
      if (res.success) {
        toast.success(`Đã xoá thành công tất cả ${count} mục lục`);
        setSelectedVolIds(new Set());
        setShowDeleteAllModal(false);
        loadStory();
      } else {
        toast.error(res.error || "Không thể xoá tất cả mục lục");
      }
    } catch (err: any) {
      toast.error(err.message || "Lỗi khi xoá mục lục");
    } finally {
      setIsDeletingBulk(false);
    }
  };

  // Reorder Volume Drag & Drop handler
  const handleDropVolume = async (targetIdx: number) => {
    if (draggedVolIdx === null || draggedVolIdx === targetIdx || !story) {
      setDraggedVolIdx(null);
      setDragOverVolIdx(null);
      return;
    }
    const newVolumes = [...story.volumes];
    const [movedVol] = newVolumes.splice(draggedVolIdx, 1);
    newVolumes.splice(targetIdx, 0, movedVol);
    newVolumes.forEach((v, idx) => {
      v.number = idx + 1;
    });

    setStory({ ...story, volumes: newVolumes });
    setDraggedVolIdx(null);
    setDragOverVolIdx(null);

    const res = await storyApi.reorderVolumes(story.id, newVolumes.map((v) => v.id));
    if (res.success) {
      toast.success(`Đã đổi vị trí: ${movedVol.title || 'Mục lục'}`);
    } else {
      toast.error("Không thể lưu thứ tự mục lục");
      loadStory();
    }
  };

  // Move Volume via Up/Down buttons
  const handleMoveVolume = async (fromIdx: number, toIdx: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!story || toIdx < 0 || toIdx >= namedVolumes.length || fromIdx === toIdx) return;
    const newVolumes = [...story.volumes];
    const [movedVol] = newVolumes.splice(fromIdx, 1);
    newVolumes.splice(toIdx, 0, movedVol);
    newVolumes.forEach((v, idx) => {
      v.number = idx + 1;
    });

    setStory({ ...story, volumes: newVolumes });

    const res = await storyApi.reorderVolumes(story.id, newVolumes.map((v) => v.id));
    if (res.success) {
      toast.success(`Đã di chuyển: ${movedVol.title || 'Mục lục'}`);
    } else {
      toast.error("Không thể lưu thứ tự");
      loadStory();
    }
  };

  // Reorder Chapter Drag & Drop handler
  const handleDropChapter = async (targetVolId: string, targetChapIdx: number) => {
    if (!story || !draggedChap || (draggedChap.volId === targetVolId && draggedChap.chapIdx === targetChapIdx)) {
      setDraggedChap(null);
      setDragOverChap(null);
      return;
    }
    const vol = story.volumes.find((v) => v.id === targetVolId);
    if (!vol) return;

    if (draggedChap.volId === targetVolId) {
      const newChapters = [...vol.chapters];
      const [movedChap] = newChapters.splice(draggedChap.chapIdx, 1);
      newChapters.splice(targetChapIdx, 0, movedChap);
      newChapters.forEach((c, idx) => {
        c.number = idx + 1;
      });
      vol.chapters = newChapters;
      setStory({ ...story });
      setDraggedChap(null);
      setDragOverChap(null);

      const res = await storyApi.reorderChapters(story.id, targetVolId, newChapters.map((c) => c.id));
      if (res.success) {
        toast.success(`Đã đổi thứ tự: ${movedChap.title}`);
      } else {
        loadStory();
      }
    }
  };

  // Move Chapter via Up/Down buttons
  const handleMoveChapter = async (volId: string, fromIdx: number, toIdx: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!story) return;
    const vol = story.volumes.find((v) => v.id === volId);
    if (!vol || toIdx < 0 || toIdx >= vol.chapters.length || fromIdx === toIdx) return;

    const newChapters = [...vol.chapters];
    const [movedChap] = newChapters.splice(fromIdx, 1);
    newChapters.splice(toIdx, 0, movedChap);
    newChapters.forEach((c, idx) => {
      c.number = idx + 1;
    });
    vol.chapters = newChapters;
    setStory({ ...story });

    const res = await storyApi.reorderChapters(story.id, volId, newChapters.map((c) => c.id));
    if (res.success) {
      toast.success(`Đã di chuyển: ${movedChap.title}`);
    } else {
      loadStory();
    }
  };

  // Inline rename volume
  const handleStartEditVolume = (vol: Volume, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingVolId(vol.id);
    setEditingVolTitle(vol.title || "");
  };

  const handleSaveVolumeTitle = async (volId: string, e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!story || !editingVolTitle.trim()) {
      setEditingVolId(null);
      return;
    }
    const res = await storyApi.updateVolume(story.id, volId, editingVolTitle.trim());
    if (res.success) {
      toast.success("Đã đổi tên Mục lục thành công!");
      setEditingVolId(null);
      loadStory();
    } else {
      toast.error("Không thể đổi tên mục lục");
    }
  };

  // Add new volume
  const handleAddNewVolume = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!story || !newVolTitle.trim()) return;
    const res = await storyApi.addVolume(story.id, newVolTitle.trim());
    if (res.success) {
      toast.success(`Đã thêm Mục lục "${newVolTitle.trim()}"!`);
      setNewVolTitle("");
      setIsAddingVol(false);
      loadStory();
    } else {
      toast.error("Không thể thêm mục lục");
    }
  };

  if (loading || !story) {
    return (
      <div className="py-20 text-center text-zinc-400">
        <p className="text-sm">{loading ? "Đang tải thông tin truyện..." : "Không tìm thấy truyện"}</p>
        {!loading && <button type="button" onClick={onBack} className="mt-3 underline">Quay lại danh sách truyện</button>}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 transition-colors w-fit"
        >
          Quay lại danh sách truyện
        </button>

        {/* Action Tabs Navigation */}
        <div className="flex items-center p-1 rounded-xl bg-zinc-100 border border-zinc-200 text-xs font-semibold self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveSubTab("chapters")}
            className={"px-3 py-1.5 rounded-lg transition-all flex items-center justify-center " + (
              activeSubTab === "chapters"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-500 hover:text-zinc-900"
            )}
          >
            <span>Chương truyện ({namedVolumes.length} mục lục)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab("info")}
            className={"px-3 py-1.5 rounded-lg transition-all flex items-center justify-center " + (
              activeSubTab === "info"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-500 hover:text-zinc-900"
            )}
          >
            <span>Thông tin truyện</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab("pdf-upload")}
            className={"px-3 py-1.5 rounded-lg transition-all flex items-center justify-center " + (
              activeSubTab === "pdf-upload"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-500 hover:text-zinc-900"
            )}
          >
            <span>Nạp file</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab("manual-upload")}
            className={"px-3 py-1.5 rounded-lg transition-all flex items-center justify-center " + (
              activeSubTab === "manual-upload"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-500 hover:text-zinc-900"
            )}
          >
            <span>Đăng chương</span>
          </button>
        </div>
      </div>

      {/* Story Summary Card */}
      <div className="p-5 rounded-2xl bg-white border border-zinc-200 shadow-sm flex flex-col sm:flex-row gap-5 items-start">
        <img
          src={story.coverImage}
          alt={story.title}
          className="w-20 h-28 object-cover rounded-xl shadow-sm bg-zinc-100 flex-shrink-0"
        />
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-zinc-900">
                {story.title}
              </h2>
              {story.hot && (
                <span className="px-2 py-0.5 rounded-md bg-zinc-900 text-white text-[10px] font-bold">
                  Nổi bật
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setLockTarget({})}
              className="px-3 py-1 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-semibold text-zinc-700 flex items-center gap-1 shadow-sm"
            >
              <LockKeyhole className={`w-3.5 h-3.5 ${story.readingLock ? "text-amber-700" : "text-zinc-500"}`} />
              <span>{story.readingChange ? "Tiếp tục cập nhật mật khẩu" : "Mật khẩu truyện"}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsEditStoryModalOpen(true)}
              className="px-3 py-1 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-semibold text-zinc-700 flex items-center gap-1 shadow-sm"
            >
              <Edit className="w-3.5 h-3.5 text-zinc-500" />
              <span>Sửa thông tin</span>
            </button>
            </div>
          </div>

          {story.hanVietTitle && (
            <p className="text-xs text-zinc-500">
              Tên Hán Việt: <span className="text-zinc-700 italic">{story.hanVietTitle}</span>
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1 text-xs text-zinc-600">
            <p>Tác giả: <span className="font-semibold text-zinc-900">{story.author}</span></p>
            {story.originalStatus && <p>Bản gốc: <span className="font-medium text-zinc-900">{story.originalStatus}</span></p>}
            {story.editStatus && <p>Bản edit: <span className="font-medium text-zinc-900">{story.editStatus}</span></p>}
            {story.editor && <p className="col-span-full">Edit: <span className="font-medium text-zinc-900">{story.editor}</span></p>}
            {story.editorBeta && <p className="col-span-full">Editor + Beta: <span className="font-medium text-zinc-900">{story.editorBeta}</span></p>}
          </div>

          <div className="flex flex-wrap gap-1 pt-1">
            {story.genres.map((g) => (
              <span key={g} className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[11px] font-medium">
                {g}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Content Area Based on Active SubTab */}
      {activeSubTab === "info" && (
        <div className="p-6 rounded-2xl bg-white border border-zinc-200 shadow-sm space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h3 className="font-bold text-sm text-zinc-900">Chi tiết Thông tin Tác phẩm & Văn án</h3>
            <button
              type="button"
              onClick={() => setIsEditStoryModalOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold shadow-sm"
            >
              Chỉnh sửa thông tin
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-100 space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 uppercase">Tên Hán Việt</span>
              <p className="font-medium text-zinc-800">{story.hanVietTitle || "Chưa cập nhật"}</p>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-100 space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 uppercase">Người làm bìa (Designer)</span>
              <p className="font-medium text-zinc-800">{story.coverCredit || "Chưa rõ"}</p>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-100 space-y-1">
              {story.editor && <>
                <span className="text-[11px] font-semibold text-zinc-400 uppercase">Edit</span>
                <p className="font-medium text-zinc-800">{story.editor}</p>
              </>}
              {(story.editorBeta || !story.editor) && <>
                <span className="text-[11px] font-semibold text-zinc-400 uppercase">Editor + Beta</span>
                <p className="font-medium text-zinc-800">{story.editorBeta || "Chưa cập nhật"}</p>
              </>}
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-100 space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 uppercase">Nguồn convert</span>
              <p className="font-medium text-zinc-800">
                {story.convertSource || "Chưa có"} {story.convertLink && (
                  <a href={story.convertLink} target="_blank" rel="noreferrer" className="text-zinc-500 underline ml-1 hover:text-zinc-900">
                    (Mở link)
                  </a>
                )}
              </p>
            </div>
          </div>

          {/* Van an */}
          <div className="space-y-1.5 pt-2">
            <h4 className="font-bold text-xs uppercase tracking-wider text-zinc-500">Văn án tác phẩm</h4>
            <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-100 text-xs font-serif leading-relaxed text-zinc-800 whitespace-pre-wrap">
              {story.description || "Chưa có văn án."}
            </div>
          </div>

          {/* Warning */}
          {story.warning && (
            <div className="p-3.5 rounded-xl bg-stone-100 border border-stone-200 text-xs text-stone-800 space-y-1">
              <span className="font-bold uppercase tracking-wider text-[11px] text-stone-900">Lưu ý / Cảnh báo độc giả:</span>
              <p className="leading-relaxed">{story.warning}</p>
            </div>
          )}
        </div>
      )}

      {activeSubTab === "pdf-upload" && (
        <div className="p-5 rounded-2xl bg-white border border-zinc-200 shadow-sm">
          <AdminPDFUploadStudio
            storyId={story.id}
            onSuccess={(updatedStoryId) => {
              if (updatedStoryId !== storyId) {
                onOpenStory(updatedStoryId);
                return;
              }
              void loadStory(false);
              setActiveSubTab("chapters");
            }}
          />
        </div>
      )}

      {activeSubTab === "manual-upload" && (
        <div className="p-5 rounded-2xl bg-white border border-zinc-200 shadow-sm">
          <AdminChapterUploadView
            initialStoryId={story.id}
            onBack={() => setActiveSubTab("chapters")}
            onSuccess={(updatedStoryId) => {
              if (updatedStoryId !== storyId) {
                onOpenStory(updatedStoryId);
                return;
              }
              void loadStory(false);
              setActiveSubTab("chapters");
            }}
          />
        </div>
      )}

      {activeSubTab === "chapters" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-1 border-b border-zinc-100">
            <div>
              <h3 className="font-bold text-base text-zinc-900">
                Chương truyện
              </h3>
              <p className="text-xs text-zinc-500 font-medium mt-0.5">
                Kéo thả biểu tượng <b>⠿</b> hoặc bấm mũi tên <b>↑ ↓</b> để thay đổi thứ tự hiển thị.
              </p>
            </div>
            
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const allExpanded = story.volumes.every((v) => expandedVolIds[v.id] ?? v.id === UNGROUPED_CHAPTERS_ID);
                  const newState: Record<string, boolean> = {};
                  story.volumes.forEach((v) => {
                    newState[v.id] = !allExpanded;
                  });
                  setExpandedVolIds(newState);
                }}
                className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-semibold shadow-sm transition-all"
              >
                {story.volumes.every((v) => expandedVolIds[v.id] ?? v.id === UNGROUPED_CHAPTERS_ID) ? "Thu gọn tất cả" : "Mở rộng tất cả"}
              </button>

              <button
                type="button"
                onClick={() => setIsAddingVol(true)}
                className="px-3.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-semibold shadow-sm transition-all flex items-center gap-1.5"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Thêm Mục lục</span>
              </button>
            </div>
          </div>

          {/* Form Thêm Mục lục mới */}
          {isAddingVol && (
            <form onSubmit={handleAddNewVolume} className="p-4 rounded-2xl border border-zinc-300 bg-zinc-50/80 space-y-3 animate-in fade-in duration-150">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-zinc-900 flex items-center gap-1.5">
                  <FolderPlus className="w-4 h-4 text-zinc-700" />
                  <span>Tạo Mục lục mới</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingVol(false);
                    setNewVolTitle("");
                  }}
                  className="p-1 text-zinc-400 hover:text-zinc-700 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newVolTitle}
                  onChange={(e) => setNewVolTitle(e.target.value)}
                  placeholder={`Ví dụ: Mục lục ${story.volumes.length + 1} - Phần mới...`}
                  className="flex-1 px-3.5 py-2 rounded-xl border border-zinc-300 bg-white text-xs font-semibold text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-400"
                  autoFocus
                  required
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-bold shadow-sm flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Lưu Mục lục</span>
                </button>
              </div>
            </form>
          )}

          {bulkIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs">
              <div className="space-y-1">
                <label className="flex cursor-pointer items-center gap-2 font-medium text-zinc-700">
                  <input
                    type="checkbox"
                    aria-label={`Chọn tất cả ${bulkItemLabel}`}
                    checked={allBulkSelected}
                    ref={(element) => {
                      if (element) element.indeterminate = selectedBulkIds.length > 0 && !allBulkSelected;
                    }}
                    onChange={toggleSelectAllBulk}
                    className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
                  />
                  {selectedBulkIds.length > 0
                    ? `Đã chọn ${selectedBulkIds.length} / ${bulkIds.length} ${bulkItemLabel}`
                    : `Chọn tất cả (${bulkIds.length} ${bulkItemLabel})`}
                </label>
                {chapterIds.length > 0 && (
                  <p className="text-zinc-500">
                    {chapterIds.length - looseChapterIds.size} chương trong mục lục · {looseChapterIds.size} chương lẻ
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {chapterIds.length > 0 && volumeIds.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleBulkSelectionMode}
                    className="rounded-lg border border-zinc-200 px-3 py-1.5 font-semibold text-zinc-700 hover:bg-zinc-50"
                  >
                    {selectingChapters ? "Chọn theo mục lục" : "Chọn theo chương"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={openBulkDelete}
                  className="flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {bulkDeleteLabel}
                </button>
              </div>
            </div>
          )}

          {story.volumes.length === 0 ? (
            <div className="p-12 rounded-2xl bg-white border border-zinc-200 text-center space-y-3 shadow-sm">
              <BookOpen className="w-10 h-10 text-zinc-300 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-zinc-700">Chưa có chương nào trong truyện này</p>
                <p className="text-xs text-zinc-400">Bạn có thể tải file PDF/Word lên để hệ thống tự động bóc tách hoặc đăng thủ công.</p>
              </div>
              <div className="flex justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveSubTab("pdf-upload")}
                  className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold shadow-sm transition-all"
                >
                  Nạp file
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubTab("manual-upload")}
                  className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-semibold shadow-sm transition-all"
                >
                  Đăng chương thủ công
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 pt-1">
              {story.volumes.map((volume, vIdx) => {
                const isUngrouped = volume.id === UNGROUPED_CHAPTERS_ID;
                const isExpanded = expandedVolIds[volume.id] ?? isUngrouped;
                const isBeingDragged = draggedVolIdx === vIdx;
                const isOver = dragOverVolIdx === vIdx && draggedVolIdx !== vIdx;

                return (
                  <div
                    key={volume.id || vIdx}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!isUngrouped && draggedVolIdx !== null && dragOverVolIdx !== vIdx) {
                        setDragOverVolIdx(vIdx);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverVolIdx === vIdx) {
                        setDragOverVolIdx(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (!isUngrouped) handleDropVolume(vIdx);
                    }}
                    className={`py-1.5 transition-all duration-150 ${
                      selectedVolIds.has(volume.id)
                        ? "bg-rose-50/50 rounded-xl"
                        : ""
                    } ${
                      isBeingDragged
                        ? "opacity-30 bg-zinc-100 rounded-xl"
                        : isOver
                        ? "bg-zinc-100/90 rounded-xl ring-1 ring-zinc-900/10 shadow-xs"
                        : ""
                    }`}
                  >
                    {/* Compact Volume Header (Borderless & Flat) */}
                    <div
                      onClick={() => toggleVolCollapse(volume.id)}
                      className="p-2 sm:px-2.5 rounded-xl flex items-center justify-between cursor-pointer select-none hover:bg-zinc-100/70 transition-colors group/vol"
                    >
                      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 mr-2">
                        {!isUngrouped && <>
                        {/* Checkbox multi-select */}
                        {!selectingChapters && (
                          <input
                            type="checkbox"
                            aria-label={`Chọn mục lục ${volume.title}`}
                            checked={selectedVolIds.has(volume.id)}
                            onChange={(e) => {
                              e.stopPropagation();
                              toggleSelectVolume(volume.id);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="w-4 h-4 rounded text-zinc-900 focus:ring-zinc-900 border-zinc-300 cursor-pointer flex-shrink-0"
                          />
                        )}

                        {/* Drag Handle */}
                        <div
                          draggable={true}
                          onDragStart={(e) => {
                            e.stopPropagation();
                            e.dataTransfer.setData("text/plain", volume.id);
                            setDraggedVolIdx(vIdx);
                          }}
                          onDragEnd={() => {
                            setDraggedVolIdx(null);
                            setDragOverVolIdx(null);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="cursor-grab active:cursor-grabbing p-1 rounded-md text-zinc-300 group-hover/vol:text-zinc-600 hover:bg-zinc-200/70 transition-colors flex-shrink-0"
                          title="Kéo thả để thay đổi vị trí Mục lục"
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                        </div>

                        {/* Order badge */}
                        <span className="text-[11px] font-semibold text-zinc-400 flex-shrink-0">
                          #{vIdx + 1}
                        </span>
                        </>}

                        {/* Volume Title (Inline Edit support) */}
                        {editingVolId === volume.id ? (
                          <form
                            onSubmit={(e) => handleSaveVolumeTitle(volume.id, e)}
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center gap-1.5 flex-1 max-w-sm"
                          >
                            <input
                              type="text"
                              value={editingVolTitle}
                              onChange={(e) => setEditingVolTitle(e.target.value)}
                              className="px-2.5 py-1 rounded-lg border border-zinc-300 bg-white text-xs font-bold text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-400 w-full"
                              autoFocus
                            />
                            <button
                              type="submit"
                              className="p-1 rounded-lg bg-zinc-900 text-white hover:bg-black"
                              title="Lưu tên"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingVolId(null);
                              }}
                              className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700"
                              title="Huỷ"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h4 className="font-semibold text-xs sm:text-sm text-zinc-900 group-hover/vol:text-black transition-colors truncate">
                              {isUngrouped ? "Chương lẻ" : volume.title}
                            </h4>
                            <span className="text-[11px] font-normal text-zinc-400 flex-shrink-0">
                              ({volume.chapters.length})
                            </span>
                            {!isUngrouped && <button
                              type="button"
                              onClick={(e) => handleStartEditVolume(volume, e)}
                              className="p-1 rounded text-zinc-400 hover:text-zinc-900 opacity-0 group-hover/vol:opacity-100 transition-opacity"
                              title="Đổi tên Mục lục"
                            >
                              <Edit className="w-3 h-3" />
                            </button>}
                          </div>
                        )}
                      </div>

                      {/* Action buttons on Volume Header */}
                      <div className="flex items-center gap-1 sm:gap-1.5 text-xs text-zinc-500 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                        {!isUngrouped && <>
                        {/* Move Up / Down Buttons */}
                        <div className="flex items-center opacity-0 group-hover/vol:opacity-100 transition-opacity">
                          <button
                            type="button"
                            disabled={vIdx === 0}
                            onClick={(e) => handleMoveVolume(vIdx, vIdx - 1, e)}
                            className="p-1 rounded hover:bg-zinc-200/70 text-zinc-500 hover:text-zinc-900 disabled:opacity-10 disabled:hover:bg-transparent"
                            title="Di chuyển lên trên"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={vIdx === namedVolumes.length - 1}
                            onClick={(e) => handleMoveVolume(vIdx, vIdx + 1, e)}
                            className="p-1 rounded hover:bg-zinc-200/70 text-zinc-500 hover:text-zinc-900 disabled:opacity-10 disabled:hover:bg-transparent"
                            title="Di chuyển xuống dưới"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Delete Volume */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteVolumeTarget(volume);
                          }}
                          className="p-1 rounded text-zinc-500 hover:text-rose-600 hover:bg-rose-50"
                          title="Bỏ mục lục hoặc xoá cả chương"
                          aria-label="Xử lý mục lục"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        </>}

                        {/* Toggle Expand Icon */}
                        <span 
                          onClick={() => toggleVolCollapse(volume.id)}
                          className="text-zinc-400 group-hover/vol:text-zinc-700 p-1 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          {isExpanded ? <Minus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                        </span>
                      </div>
                    </div>

                    {/* Compact Chapters List with Drag & Drop */}
                    {isExpanded && (
                      <div className="pl-3 sm:pl-4 py-1 space-y-0.5 border-l-2 border-zinc-200/70 ml-3 my-1">
                        {volume.chapters.length === 0 ? (
                          <div className="py-2 px-2 text-zinc-400 text-xs italic">
                            Chưa có chương nào trong mục lục này.
                          </div>
                        ) : (
                          volume.chapters.map((chapter, cIdx) => {
                            const isChapActive = chapter.isActive !== false;
                            const isChapBeingDragged = draggedChap?.volId === volume.id && draggedChap?.chapIdx === cIdx;
                            const isChapOver = dragOverChap?.volId === volume.id && dragOverChap?.chapIdx === cIdx && !isChapBeingDragged;

                            return (
                              <div
                                key={chapter.id || cIdx}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  if (draggedChap && (dragOverChap?.volId !== volume.id || dragOverChap?.chapIdx !== cIdx)) {
                                    setDragOverChap({ volId: volume.id, chapIdx: cIdx });
                                  }
                                }}
                                onDragLeave={() => {
                                  if (dragOverChap?.volId === volume.id && dragOverChap?.chapIdx === cIdx) {
                                    setDragOverChap(null);
                                  }
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  handleDropChapter(volume.id, cIdx);
                                }}
                                className={`px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-all duration-100 group ${
                                  isChapBeingDragged
                                    ? "opacity-30 bg-zinc-100"
                                    : isChapOver
                                    ? "bg-zinc-100 border-t-2 border-zinc-900"
                                    : "hover:bg-zinc-100/70"
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  {selectingChapters && (
                                    <input
                                      type="checkbox"
                                      aria-label={`Chọn ${chapter.title}`}
                                      checked={selectedChapterIds.has(chapter.id)}
                                      onChange={() => toggleSelectChapter(chapter.id)}
                                      className="h-4 w-4 flex-shrink-0 cursor-pointer rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
                                    />
                                  )}
                                  {/* Chapter Drag Handle */}
                                  <div
                                    draggable={true}
                                    onDragStart={(e) => {
                                      e.stopPropagation();
                                      e.dataTransfer.setData("text/plain", chapter.id);
                                      setDraggedChap({ volId: volume.id, chapIdx: cIdx });
                                    }}
                                    onDragEnd={() => {
                                      setDraggedChap(null);
                                      setDragOverChap(null);
                                    }}
                                    className="cursor-grab active:cursor-grabbing p-0.5 rounded text-zinc-300 group-hover:text-zinc-600 hover:bg-zinc-200/60 transition-colors flex-shrink-0"
                                    title="Kéo thả để đổi thứ tự chương"
                                  >
                                    <GripVertical className="w-3 h-3" />
                                  </div>

                                  <span className="font-medium text-sm text-zinc-800 hover:text-black truncate">
                                    {chapter.title}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1 flex-shrink-0">
                                  {/* Chapter Up/Down quick buttons */}
                                  <div className="flex items-center opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                      type="button"
                                      disabled={cIdx === 0}
                                      onClick={(e) => handleMoveChapter(volume.id, cIdx, cIdx - 1, e)}
                                      className="p-1 text-zinc-400 hover:text-zinc-900 disabled:opacity-10"
                                      title="Lên trên"
                                    >
                                      <ChevronUp className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={cIdx === volume.chapters.length - 1}
                                      onClick={(e) => handleMoveChapter(volume.id, cIdx, cIdx + 1, e)}
                                      className="p-1 text-zinc-400 hover:text-zinc-900 disabled:opacity-10"
                                      title="Xuống dưới"
                                    >
                                      <ChevronDown className="w-3 h-3" />
                                    </button>
                                  </div>

                                  {/* Status Toggle */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleChapterStatus(chapter)}
                                    className={"px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors " + (
                                      isChapActive
                                        ? "text-emerald-700 hover:bg-emerald-50"
                                        : "text-zinc-400 hover:bg-zinc-100 line-through"
                                    )}
                                    title="Bật / Tắt hiển thị chương này"
                                  >
                                    {isChapActive ? "Hiện" : "Ẩn"}
                                  </button>

                                  {/* Read on User Web */}
                                  {onReadChapterOnWeb && (
                                    <button
                                      type="button"
                                      onClick={() => onReadChapterOnWeb(story.id, chapter.id)}
                                      className="p-1 rounded text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
                                      title="Mở đọc trên Web"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </button>
                                  )}

                                  {/* Edit Chapter */}
                                  <button
                                    type="button"
                                    onClick={() => setLockTarget({ chapterId: chapter.id })}
                                    className={`p-1 rounded hover:bg-zinc-100 ${chapter.readingLock ? "text-amber-700" : "text-zinc-400 hover:text-zinc-900"}`}
                                    aria-label={`Mật khẩu chương ${chapter.number}`}
                                    title="Mật khẩu chương"
                                  >
                                    <LockKeyhole className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditChapter(chapter)}
                                    className="p-1 rounded text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
                                    title="Sửa nội dung"
                                  >
                                    <Edit className="w-3 h-3" />
                                  </button>

                                  {/* Delete Chapter */}
                                  <button
                                    type="button"
                                    onClick={() => setDeleteChapterTarget({ ids: [chapter.id], title: chapter.title })}
                                    className="p-1 rounded text-zinc-400 hover:text-rose-600 hover:bg-rose-50"
                                    title="Xoá chương"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Edit Story Modal */}
      {isEditStoryModalOpen && (
        <AdminStoryModal
          isOpen={isEditStoryModalOpen}
          storyToEdit={story}
          onClose={() => setIsEditStoryModalOpen(false)}
          onSuccess={() => {
            setIsEditStoryModalOpen(false);
            loadStory();
          }}
        />
      )}

      {/* Edit Chapter Modal */}
      {lockTarget && (!lockTarget.chapterId || lockChapter) && (
        <AdminReadingLockModal
          key={lockTarget.chapterId || story.id}
          story={story}
          chapter={lockChapter}
          onClose={() => setLockTarget(null)}
          onSaved={() => void loadStory(false)}
        />
      )}

      {editingChapter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 w-full max-w-xl space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <h4 className="font-bold text-sm text-zinc-900">Sửa Chương: {editingChapter.title}</h4>
              <button
                type="button"
                onClick={() => setEditingChapter(null)}
                className="p-1 text-zinc-400 hover:text-zinc-900 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveChapter} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Tiêu đề chương
                </label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-900"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Số thứ tự chương
                </label>
                <input
                  type="number"
                  value={editNumber}
                  onChange={(e) => setEditNumber(parseInt(e.target.value, 10) || 1)}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-900"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Nội dung chương
                  </label>
                  {isLoadingChapterContent && (
                    <span className="text-[11px] text-zinc-500 font-medium animate-pulse flex items-center gap-1">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Đang tải nội dung chương từ Cloud...</span>
                    </span>
                  )}
                </div>
                <textarea
                  rows={8}
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  placeholder={isLoadingChapterContent ? "Đang tải dữ liệu chương..." : "Nhập hoặc chỉnh sửa nội dung chương..."}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 text-xs font-serif leading-relaxed text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-400"
                  disabled={isLoadingChapterContent}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setEditingChapter(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-zinc-600 hover:bg-zinc-100"
                >
                  Huỷ
                </button>
                <button
                  type="submit"
                  disabled={savingChapter || isLoadingChapterContent}
                  className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-black text-white text-xs font-semibold shadow-sm disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingChapter ? "Đang lưu..." : "Lưu thay đổi"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Chapter Confirmation Modal */}
      {deleteChapterTarget && (
        <div role="alertdialog" aria-modal="true" aria-labelledby="delete-chapters-title" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 w-full max-w-md space-y-4 shadow-xl">
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-5 h-5" />
            </div>

            <div className="text-center space-y-1">
              <h3 id="delete-chapters-title" className="text-sm font-bold text-zinc-900">
                {deleteChapterTarget.all ? "Xoá toàn bộ chương của truyện?" : "Xác nhận xoá chương?"}
              </h3>
              <p className="text-xs text-zinc-500">
                {deleteChapterTarget.title
                  ? <>Xoá vĩnh viễn chương <strong>{deleteChapterTarget.title}</strong>?</>
                  : <>Xoá vĩnh viễn <strong>{deleteChapterTarget.ids.length} chương</strong> của truyện <strong>{story.title}</strong>?</>}
              </p>
              {!deleteChapterTarget.title && (
                <p className="text-xs text-rose-700">
                  Gồm {deleteChapterTarget.ids.length - looseDeleteCount} chương trong mục lục và {looseDeleteCount} chương lẻ.
                </p>
              )}
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                autoFocus
                disabled={isDeletingChapters}
                onClick={() => setDeleteChapterTarget(null)}
                className="flex-1 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                Huỷ bỏ
              </button>
              <button
                type="button"
                disabled={isDeletingChapters}
                onClick={handleDeleteChapters}
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm disabled:opacity-50"
              >
                {isDeletingChapters ? "Đang xoá..." : "Xoá chương"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Volume Confirmation Modal */}
      {deleteVolumeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 w-full max-w-md space-y-4 shadow-xl">
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-5 h-5" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-zinc-900">
                Xử lý mục lục
              </h3>
              <p className="text-xs text-zinc-500">
                Mục lục <strong>{deleteVolumeTarget.title}</strong> có <strong>{deleteVolumeTarget.chapters.length} chương</strong>. Bạn có thể giữ lại các chương hoặc xóa cả nội dung.
              </p>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={() => setDeleteVolumeTarget(null)}
                className="flex-1 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                Huỷ bỏ
              </button>
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={() => handleUngroupVolumes([deleteVolumeTarget.id])}
                className="flex-1 py-2 px-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-semibold disabled:opacity-50"
              >
                Bỏ mục lục, giữ chương
              </button>
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={handleDeleteVolume}
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm"
              >
                Xoá cả chương
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Multiple Volumes Confirmation Modal */}
      {showDeleteBulkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 w-full max-w-md space-y-4 shadow-xl">
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-5 h-5" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-zinc-900">
                Xử lý {currentVolumeSelection.length} mục lục đã chọn
              </h3>
              <p className="text-xs text-zinc-500">
                Chọn giữ lại chương hoặc xoá vĩnh viễn nội dung trong các mục lục đã chọn.
              </p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={() => setShowDeleteBulkModal(false)}
                className="flex-1 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 transition-colors disabled:opacity-50"
              >
                Huỷ bỏ
              </button>
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={() => handleUngroupVolumes(currentVolumeSelection)}
                className="flex-1 py-2 px-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-semibold disabled:opacity-50"
              >
                Bỏ mục lục, giữ chương
              </button>
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={handleDeleteSelectedVolumes}
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                {isDeletingBulk ? "Đang xoá..." : `Xoá ${currentVolumeSelection.length} mục lục`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete All Volumes Confirmation Modal */}
      {showDeleteAllModal && story && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 w-full max-w-md space-y-4 shadow-xl">
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-5 h-5" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-zinc-900">
                Xử lý tất cả mục lục
              </h3>
              <p className="text-xs text-zinc-500">
                Chọn giữ lại chương hoặc xoá vĩnh viễn nội dung trong <strong>{namedVolumes.length} mục lục</strong>.
              </p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={() => setShowDeleteAllModal(false)}
                className="flex-1 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 transition-colors disabled:opacity-50"
              >
                Huỷ bỏ
              </button>
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={() => handleUngroupVolumes(namedVolumes.map((volume) => volume.id))}
                className="flex-1 py-2 px-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-semibold disabled:opacity-50"
              >
                Bỏ mục lục, giữ chương
              </button>
              <button
                type="button"
                disabled={isDeletingBulk}
                onClick={handleDeleteAllVolumes}
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                {isDeletingBulk ? "Đang xử lý..." : "Xoá cả chương"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
