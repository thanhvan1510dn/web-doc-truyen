import React, { useState, useEffect, useId, useRef } from "react";
import {
  CheckCircle2, RefreshCw, Files, ChevronDown, ChevronUp,
  Plus, X, Edit3, Check, Scissors, Trash2, Sparkles, AlertCircle, ArrowRight
} from "lucide-react";
import { storyApi } from "../../api";
import { Story, StoryGenre, UNGROUPED_CHAPTERS_ID } from "../../types/story";
import { prepareStoryCover } from "../../utils/storyCover";
import { documentParserService, DocumentParseResult, ParsedVolume } from "../../services/documentParserService";
import { getChapterVolumeScope } from "../../services/storyStorage";
import { useToast } from "../common/Toast";

interface AdminPDFUploadStudioProps {
  storyId?: string;
  onSuccess?: (storyId: string) => void;
}

// --- per-file parse state ---
type FileParseStatus = "pending" | "parsing" | "done" | "error";

const CHAPTER_GROUPING_OPTIONS = [
  { value: "auto", label: "Tự động theo cấu trúc tệp" },
  { value: "grouped", label: "Xếp tất cả vào mục lục" },
  { value: "ungrouped", label: "Lưu tất cả thành chương lẻ" },
] as const;
type ChapterGrouping = (typeof CHAPTER_GROUPING_OPTIONS)[number]["value"];

interface FileEntry {
  id: string; // unique per entry
  file: File;
  status: FileParseStatus;
  progress: number;
  progressMsg: string;
  result?: DocumentParseResult;
  error?: string;
}

// Helper: lấy số chương bắt đầu của một Volume để sắp xếp tự nhiên
function getVolumeStartChapter(vol: ParsedVolume): number {
  if (getChapterVolumeScope(vol.title)) {
    return 999000;
  }
  const chaps = vol.chapters.map((c) => c.number).filter((n) => typeof n === "number" && n > 0);
  if (chaps.length > 0) return Math.min(...chaps);
  const match = (vol.title || "").match(/\b(\d{1,5})\b/);
  return match ? parseInt(match[1], 10) : 999999;
}

function extractArcName(title: string): string {
  const m = (title || "").match(/[\(\[【]\s*\d{1,5}\s*[-–—~至到]\s*\d{1,5}\s*[\)\]】]\s*(.+)$/);
  if (m && m[1]) return m[1].trim().toLowerCase();
  return "";
}

function getVolumeRange(vol: ParsedVolume): { min: number; max: number } {
  const nums = vol.chapters.map((c) => c.number).filter((n) => typeof n === "number" && n > 0);
  if (nums.length > 0) return { min: Math.min(...nums), max: Math.max(...nums) };
  const m = (vol.title || "").match(/[\(\[【]\s*(\d{1,5})\s*[-–—~至到]\s*(\d{1,5})\s*[\)\]】]/);
  if (m) return { min: parseInt(m[1], 10), max: parseInt(m[2], 10) };
  return { min: 999999, max: 999999 };
}

function consolidateAdjacentVolumes(vols: ParsedVolume[]): ParsedVolume[] {
  if (vols.length <= 1) return vols;
  const result: ParsedVolume[] = [];
  let current = vols[0];

  for (let i = 1; i < vols.length; i++) {
    const next = vols[i];
    const curRange = getVolumeRange(current);
    const nextRange = getVolumeRange(next);
    const curArc = extractArcName(current.title);
    const nextArc = extractArcName(next.title);

    const currentScope = getChapterVolumeScope(current.title);
    const nextScope = getChapterVolumeScope(next.title);
    if (currentScope !== nextScope || Boolean(current.ungrouped) !== Boolean(next.ungrouped)) {
      result.push(current);
      current = next;
      continue;
    }

    const isSameArc = !!(curArc && nextArc && curArc === nextArc && nextRange.min - curRange.max <= 3);
    const isOrphanMerge = (current.chapters.length <= 2 || next.chapters.length <= 2) && (nextRange.min - curRange.max <= 1);
    const isOverlapping = nextRange.min <= curRange.max;
    const isSameGroup = current.title.toLowerCase() === next.title.toLowerCase() && isOverlapping;

    if (isSameArc || isSameGroup || (current.ungrouped && (isOrphanMerge || isOverlapping))) {
      // Merge next into current
      const chapterMap = new Map<number, any>();
      current.chapters.forEach((c) => chapterMap.set(c.number, c));
      next.chapters.forEach((c) => {
        const existing = chapterMap.get(c.number);
        if (!existing || (c.content && c.content.length > (existing.content || "").length)) {
          chapterMap.set(c.number, c);
        }
      });
      const mergedChapters = Array.from(chapterMap.values()).sort((a, b) => a.number - b.number);
      const newMin = Math.min(...mergedChapters.map((c) => c.number));
      const newMax = Math.max(...mergedChapters.map((c) => c.number));
      const chosenArc = curArc || nextArc;
      const formattedArc = chosenArc ? chosenArc.charAt(0).toUpperCase() + chosenArc.slice(1) : "";
      const rangeTitle = formattedArc ? `(${newMin}-${newMax}) ${formattedArc}` : `(${newMin}-${newMax})`;
      current = {
        ...current,
        title: currentScope ? current.title : rangeTitle,
        chapters: mergedChapters,
      };
    } else {
      result.push(current);
      current = next;
    }
  }
  result.push(current);
  return result;
}

// Merge multiple DocumentParseResult into one, tự động sắp xếp theo thứ tự chương tăng dần
function mergeResults(entries: FileEntry[]): DocumentParseResult | null {
  const doneEntries = entries.filter((e) => e.status === "done" && e.result);
  if (doneEntries.length === 0) return null;

  // Nếu chỉ có 1 tệp, giữ nguyên kết quả bóc tách chuẩn xác của tệp đó
  if (doneEntries.length === 1) {
    return doneEntries[0].result!;
  }

  // Multiple files with chapter ranges can supply volume boundaries for the batch.
  // Keep separately uploaded chapters and automatic text chunks loose.
  const fileVolumes = doneEntries.map((entry) => entry.result!.volumes);
  const rangeVolumes = fileVolumes.map((volumes) => {
    if (volumes.some((volume) => !volume.ungrouped)) return [];
    return volumes.filter((volume) => {
      const { min, max } = getVolumeRange(volume);
      return volume.hasChapterHeadings && min < max;
    });
  });
  const useFileRanges = rangeVolumes.filter((volumes) => volumes.length > 0).length >= 2;
  const rawVolumes = fileVolumes.flatMap((volumes, index) => volumes.map((volume) => ({
    ...volume,
    ungrouped: volume.ungrouped && !(useFileRanges && rangeVolumes[index].includes(volume)),
    chapters: [...volume.chapters].sort((a, b) => a.number - b.number),
  })));

  // TỰ ĐỘNG SẮP XẾP TẤT CẢ MỤC LỤC THEO SỐ CHƯƠNG TĂNG DẦN (3344 -> 3372 -> ... -> 3873)
  rawVolumes.sort((a, b) => getVolumeStartChapter(a) - getVolumeStartChapter(b));

  // Tự động gộp các phân đoạn mục lục liền kề thuộc cùng một vị diện hoặc chương lẻ bị tách
  const consolidatedVolumes = consolidateAdjacentVolumes(rawVolumes);

  // Loại bỏ chương trùng lặp (nếu trùng số chương, ưu tiên file xuất hiện sau)
  const chapSeen = new Set<string>();
  const dedupedVolumes: ParsedVolume[] = [];
  const groupedChapterKeys = new Set(
    consolidatedVolumes.filter((vol) => !vol.ungrouped).flatMap((vol) => {
      const scope = getChapterVolumeScope(vol.title);
      return vol.chapters.map((chapter) => `${scope}\0${chapter.number}`);
    })
  );

  for (let i = consolidatedVolumes.length - 1; i >= 0; i--) {
    const vol = consolidatedVolumes[i];
    const scope = getChapterVolumeScope(vol.title);
    const dedupedChapters = vol.chapters.filter((c) => {
      const key = `${scope}\0${c.number}`;
      if (chapSeen.has(key) || (vol.ungrouped && groupedChapterKeys.has(key))) return false;
      chapSeen.add(key);
      return true;
    });
    if (dedupedChapters.length > 0) {
      dedupedVolumes.unshift({ ...vol, chapters: dedupedChapters });
    }
  }

  // Đánh số thứ tự tuần tự chuẩn 1, 2, 3...
  const finalVolumes = dedupedVolumes.map((v, i) => ({ ...v, number: i + 1 }));

  const totalChapters = finalVolumes.reduce((s, v) => s + v.chapters.length, 0);
  const totalWords = finalVolumes.reduce(
    (s, v) => s + v.chapters.reduce((cs, c) => cs + c.wordCount, 0),
    0
  );

  return {
    fileType: doneEntries[0].result!.fileType,
    fileName: doneEntries.map((e) => e.file.name).join(", "),
    detectedTitle: doneEntries[0].result!.detectedTitle,
    totalVolumes: finalVolumes.length,
    totalChapters,
    totalWords,
    volumes: finalVolumes,
  };
}

export const AdminPDFUploadStudio: React.FC<AdminPDFUploadStudioProps> = ({ storyId, onSuccess }) => {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chapterGroupingName = useId();

  const [stories, setStories] = useState<Story[]>([]);

  // Multi-file state
  const [fileEntries, setFileEntries] = useState<FileEntry[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [isAnyParsing, setIsAnyParsing] = useState(false);
  const [showFileDetail, setShowFileDetail] = useState(false);

  // Merged result
  const [parseResult, setParseResult] = useState<DocumentParseResult | null>(null);

  // Target Mode
  const [targetMode, setTargetMode] = useState<"new" | "existing">(storyId ? "existing" : "new");
  const [selectedStoryId, setSelectedStoryId] = useState<string>(storyId || "");
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [chapterGrouping, setChapterGrouping] = useState<ChapterGrouping>("auto");
  const importVolumes = chapterGrouping === "auto"
    ? parseResult?.volumes
    : parseResult?.volumes.map((volume) => ({ ...volume, ungrouped: chapterGrouping === "ungrouped" }));
  const savedVolumeCount = importVolumes?.filter((volume) => !volume.ungrouped).length ?? 0;
  const ungroupedChapterCount = importVolumes?.reduce(
    (count, volume) => count + (volume.ungrouped ? volume.chapters.length : 0), 0
  ) ?? 0;
  const groupedChapterCount = (parseResult?.totalChapters ?? 0) - ungroupedChapterCount;

  // New Story Form (khi không có storyId)
  const [newStoryTitle, setNewStoryTitle] = useState("");
  const [newStoryAuthor, setNewStoryAuthor] = useState("");
  const [newStoryGenre, setNewStoryGenre] = useState<StoryGenre>("Huyền Huyễn");
  const [newStoryCover, setNewStoryCover] = useState(
    "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=600&q=80"
  );
  const [newStoryDesc, setNewStoryDesc] = useState("");
  const [preparingCover, setPreparingCover] = useState(false);
  const [savedStoryId, setSavedStoryId] = useState("");

  const [expandedVolIds, setExpandedVolIds] = useState<Record<number, boolean>>({});
  const [allExpanded, setAllExpanded] = useState(false);
  const [editingVolNumber, setEditingVolNumber] = useState<number | null>(null);
  const [editingVolTitle, setEditingVolTitle] = useState<string>("");
  const [isSaving, setIsSaving] = useState(false);
  const [savingProgress, setSavingProgress] = useState<{
    active: boolean;
    percent: number;
    message: string;
    isSuccess: boolean;
    totalVolumes: number;
    totalChapters: number;
  }>({
    active: false,
    percent: 0,
    message: "",
    isSuccess: false,
    totalVolumes: 0,
    totalChapters: 0,
  });

  const loadStories = async () => {
    const res = await storyApi.getStories({ includeInactive: true });
    if (res.success) {
      setStories(res.data);
    }
  };

  useEffect(() => {
    loadStories();
    if (storyId) {
      setSelectedStoryId(storyId);
      setTargetMode("existing");
    }
  }, [storyId]);

  const handleNewStoryCover = async (file: File) => {
    setPreparingCover(true);
    try {
      setNewStoryCover(await prepareStoryCover(file));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể đọc ảnh bìa");
    } finally {
      setPreparingCover(false);
    }
  };

  // Làm giàu tên vị diện từ tiêu đề các chương con
  const enrichVolumes = (
    vols: ParsedVolume[]
  ): { enriched: ParsedVolume[]; enrichedCount: number; arcNames: string[] } => {
    let enrichedCount = 0;
    const arcNames: string[] = [];

    const enriched = vols.map((vol) => {
      const chapNumbers = vol.chapters
        .map((c) => c.number)
        .filter((n) => typeof n === "number" && n > 0);
      const minCh = chapNumbers.length > 0 ? Math.min(...chapNumbers) : 0;
      const maxCh = chapNumbers.length > 0 ? Math.max(...chapNumbers) : 0;

      if (minCh > 0 && maxCh > 0) {
        const fromChaps = documentParserService.detectArcNameFromChapters(vol.chapters);
        if (fromChaps) {
          const bestTitle = `(${minCh}-${maxCh}) ${fromChaps}`;
          const currentClean = vol.title.trim();
          if (currentClean !== bestTitle) {
            enrichedCount++;
            arcNames.push(fromChaps);
            return { ...vol, title: bestTitle };
          }
        }
      }

      return vol;
    });

    return { enriched, enrichedCount, arcNames };
  };

  const handleAutoEnrichTitles = () => {
    if (!parseResult) return;
    const { enriched, enrichedCount, arcNames } = enrichVolumes(parseResult.volumes);
    setParseResult({ ...parseResult, volumes: enriched });
    if (enrichedCount > 0) {
      toast.success(`✨ Đã nhận diện và gán ${enrichedCount} tên vị diện: ${arcNames.slice(0, 3).join(", ")}${arcNames.length > 3 ? "..." : ""}`);
    } else {
      toast.info("Tên các mục lục đã ở trạng thái tối ưu (mục lục số được giữ nguyên).");
    }
  };

  // Thêm tệp tải lên
  const addFiles = async (newFiles: File[]) => {
    const valid: File[] = [];
    for (const file of newFiles) {
      const ext = file.name.split(".").pop()?.toLowerCase();
      if (!["pdf", "docx", "txt"].includes(ext || "")) {
        toast.error(`Bỏ qua ${file.name}: chỉ hỗ trợ .PDF, .DOCX, .TXT`);
        continue;
      }
      valid.push(file);
    }
    if (valid.length === 0) return;

    setParseResult(null);
    setSavingProgress((previous) => ({ ...previous, isSuccess: false }));
    if (fileEntries.length === 0) setChapterGrouping("auto");

    const newEntries: FileEntry[] = valid.map((f) => ({
      id: `${f.name}-${f.size}-${Date.now()}-${Math.random()}`,
      file: f,
      status: "pending",
      progress: 0,
      progressMsg: "",
    }));

    const newFileNames = new Set(valid.map((f) => f.name.toLowerCase()));
    setFileEntries((prev) => {
      const filteredPrev = prev.filter((e) => !newFileNames.has(e.file.name.toLowerCase()));
      return [...filteredPrev, ...newEntries];
    });
    setIsAnyParsing(true);

    for (const entry of newEntries) {
      setFileEntries((prev) =>
        prev.map((e) =>
          e.id === entry.id ? { ...e, status: "parsing", progress: 0, progressMsg: "Đang đọc..." } : e
        )
      );

      try {
        const result = await documentParserService.parseFile(
          entry.file,
          (progress: number, status: string) => {
            setFileEntries((prev) =>
              prev.map((e) =>
                e.id === entry.id ? { ...e, progress, progressMsg: status } : e
              )
            );
          }
        );

        setFileEntries((prev) =>
          prev.map((e) =>
            e.id === entry.id ? { ...e, status: "done", progress: 100, progressMsg: "Hoàn thành", result } : e
          )
        );
      } catch (err: any) {
        setFileEntries((prev) =>
          prev.map((e) =>
            e.id === entry.id
              ? { ...e, status: "error", progress: 0, progressMsg: "", error: err.message || "Lỗi đọc file" }
              : e
          )
        );
      }
    }

    setIsAnyParsing(false);
  };

  // Khi fileEntries thay đổi, tự động hợp nhất và sắp xếp
  useEffect(() => {
    const pending = fileEntries.filter((e) => e.status === "pending" || e.status === "parsing");
    const done = fileEntries.filter((e) => e.status === "done");
    if (pending.length === 0 && done.length > 0) {
      const merged = mergeResults(fileEntries);
      if (merged) {
        setParseResult(merged);

        if (done.length === 1 && merged.detectedTitle) {
          setNewStoryTitle(merged.detectedTitle);
          setNewStoryDesc(`Tác phẩm gồm ${merged.totalChapters} chương trích xuất từ ${done[0].file.name}`);
        } else if (done.length > 1 && !newStoryTitle.trim()) {
          const commonTitle = stories.length > 0 ? stories[0].title : (merged.detectedTitle || "Bút Ký Phản Công");
          setNewStoryTitle(commonTitle);
          setNewStoryDesc(`Tác phẩm gồm ${merged.totalChapters} chương gộp từ ${done.length} tệp.`);
        }

        toast.success(`Đã đọc ${done.length} tệp`);
      }
    }
  }, [fileEntries]);

  const toggleSelectAllFiles = () => {
    if (selectedFileIds.size === fileEntries.length) {
      setSelectedFileIds(new Set());
    } else {
      setSelectedFileIds(new Set(fileEntries.map((e) => e.id)));
    }
  };

  const toggleSelectFile = (id: string) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const removeFiles = (idsToRemove: string[]) => {
    const toRemoveSet = new Set(idsToRemove);
    setFileEntries((prev) => {
      const updated = prev.filter((e) => !toRemoveSet.has(e.id));
      if (updated.length === 0) {
        setParseResult(null);
      } else {
        const pending = updated.filter((e) => e.status === "pending" || e.status === "parsing");
        if (pending.length === 0) {
          const merged = mergeResults(updated);
          if (merged) {
            setParseResult(merged);
          }
        }
      }
      return updated;
    });
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      idsToRemove.forEach((id) => next.delete(id));
      return next;
    });
  };

  const removeFile = (id: string) => {
    removeFiles([id]);
  };

  const removeSelectedFiles = () => {
    if (selectedFileIds.size === 0) return;
    const count = selectedFileIds.size;
    removeFiles(Array.from(selectedFileIds));
    toast.success(`Đã xóa ${count} tệp được chọn.`);
  };

  const removeAllFiles = () => {
    setSelectedFileIds(new Set());
    resetAll();
  };

  const resetAll = () => {
    setFileEntries([]);
    setSelectedFileIds(new Set());
    setParseResult(null);
    setSavingProgress((previous) => ({ ...previous, isSuccess: false }));
    setChapterGrouping("auto");
    setExpandedVolIds({});
    setEditingVolNumber(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    toast.info("Đã xóa tất cả tệp và làm mới khu vực tải lên.");
  };

  const toggleVolumeCollapse = (volNumber: number) => {
    setExpandedVolIds((prev) => ({ ...prev, [volNumber]: !prev[volNumber] }));
  };

  const handleToggleExpandAll = () => {
    if (!parseResult) return;
    const nextState = !allExpanded;
    setAllExpanded(nextState);
    const newMap: Record<number, boolean> = {};
    if (nextState) {
      parseResult.volumes.forEach((v) => {
        newMap[v.number] = true;
      });
    }
    setExpandedVolIds(newMap);
  };

  const handleSaveVolTitle = (volNumber: number) => {
    if (!parseResult || !editingVolTitle.trim()) return;
    const updated = parseResult.volumes.map((v) =>
      v.number === volNumber ? { ...v, title: editingVolTitle.trim(), ungrouped: false } : v
    );
    setParseResult({ ...parseResult, volumes: updated });
    setEditingVolNumber(null);
    toast.success("Đã đổi tên Mục lục!");
  };

  const handleSplitVolumeAtChapter = (volNumber: number, chapNumber: number) => {
    if (!parseResult) return;
    const sourceVol = parseResult.volumes.find((v) => v.number === volNumber);
    if (!sourceVol) return;
    const splitIdx = sourceVol.chapters.findIndex((c) => c.number === chapNumber);
    if (splitIdx <= 0) { toast.error("Không thể tách ở đầu Mục lục"); return; }

    const keptChapters = sourceVol.chapters.slice(0, splitIdx);
    const movedChapters = sourceVol.chapters.slice(splitIdx);

    const suggestedTitle = movedChapters.length > 0
      ? `(${movedChapters[0].number}-${movedChapters[movedChapters.length - 1].number})`
      : `Mục lục ${parseResult.volumes.length + 1}`;

    const newVolTitle = window.prompt("Nhập tên Mục lục mới cho các chương từ #" + chapNumber + ":", suggestedTitle);
    if (!newVolTitle || !newVolTitle.trim()) return;

    let updatedKeptTitle = sourceVol.title;
    if (keptChapters.length > 0 && /^\(\d+-\d+\)/.test(sourceVol.title)) {
      updatedKeptTitle = `(${keptChapters[0].number}-${keptChapters[keptChapters.length - 1].number})`;
    }

    const newVol: ParsedVolume = { number: volNumber + 1, title: newVolTitle.trim(), chapters: movedChapters };
    const newVolumes: ParsedVolume[] = [];
    parseResult.volumes.forEach((v) => {
      if (v.number < volNumber) newVolumes.push(v);
      else if (v.number === volNumber) { newVolumes.push({ ...v, title: updatedKeptTitle, chapters: keptChapters, ungrouped: false }); newVolumes.push(newVol); }
      else newVolumes.push({ ...v, number: v.number + 1 });
    });
    newVolumes.forEach((v, idx) => { v.number = idx + 1; });
    setParseResult({ ...parseResult, totalVolumes: newVolumes.length, volumes: newVolumes });
    toast.success("Đã tách thành công: " + newVolTitle);
  };

  const handleMergeWithPrevVolume = (volNumber: number) => {
    if (!parseResult || volNumber <= 1) return;
    const prevVol = parseResult.volumes.find((v) => v.number === volNumber - 1);
    const currVol = parseResult.volumes.find((v) => v.number === volNumber);
    if (!prevVol || !currVol) return;
    const remainingVolumes = parseResult.volumes
      .filter((v) => v.number !== volNumber)
      .map((v, idx) => v.number === prevVol.number
        ? { ...v, number: idx + 1, chapters: [...v.chapters, ...currVol.chapters], ungrouped: false }
        : { ...v, number: idx + 1 });
    setParseResult({ ...parseResult, totalVolumes: remainingVolumes.length, volumes: remainingVolumes });
    toast.success("Đã gộp vào " + prevVol.title);
  };

  const handleDeleteVolume = (volNumber: number) => {
    if (!parseResult) return;
    const remainingVolumes = parseResult.volumes
      .filter((v) => v.number !== volNumber)
      .map((v, idx) => ({ ...v, number: idx + 1 }));
    const totalCh = remainingVolumes.reduce((acc, v) => acc + v.chapters.length, 0);
    const totalW = remainingVolumes.reduce((acc, v) => acc + v.chapters.reduce((ca, c) => ca + c.wordCount, 0), 0);
    setParseResult({ ...parseResult, totalVolumes: remainingVolumes.length, totalChapters: totalCh, totalWords: totalW, volumes: remainingVolumes });
    toast.info("Đã xóa mục lục " + volNumber);
  };

  const handleConfirmImport = async () => {
    if (isSaving || preparingCover) return;
    if (!parseResult || !importVolumes || parseResult.totalChapters === 0) {
      toast.error("Chưa có dữ liệu chương");
      return;
    }
    if (targetMode === "new" && !newStoryTitle.trim()) {
      toast.error("Vui lòng nhập tên truyện");
      return;
    }
    if (targetMode === "existing" && !selectedStoryId) {
      toast.error("Vui lòng chọn truyện đích");
      return;
    }

    setIsSaving(true);
    setSavedStoryId("");
    setSavingProgress({
      active: true,
      percent: 10,
      message: "Đang chuẩn bị nạp dữ liệu vào hệ thống...",
      isSuccess: false,
      totalVolumes: savedVolumeCount,
      totalChapters: parseResult.totalChapters,
    });

    const onProgress = (percent: number, message: string) => {
      setSavingProgress((prev) => ({ ...prev, percent, message }));
    };

    try {
      const result = targetMode === "new"
        ? await storyApi.importAsNewStory({
          title: newStoryTitle.trim(),
          author: newStoryAuthor.trim() || "Chưa rõ",
          coverImage: newStoryCover,
          genres: [newStoryGenre],
          status: "Đang ra",
          description: newStoryDesc.trim(),
          isActive: true,
        }, importVolumes, onProgress)
        : await storyApi.importParsedVolumes(selectedStoryId, importVolumes, replaceExisting, onProgress);

      if (!result.success) throw new Error(result.error || "Không thể nạp dữ liệu");

      setSavedStoryId(result.data.id);
      setSavingProgress((prev) => ({
        ...prev,
        active: false,
        percent: 100,
        message: "Đã lưu vào " + result.data.title,
        isSuccess: true,
      }));
      toast.success("Đã lưu truyện " + result.data.title);
    } catch (error) {
      setSavingProgress((prev) => ({ ...prev, active: false }));
      toast.error(error instanceof Error ? error.message : "Có lỗi xảy ra khi lưu");
    } finally {
      setIsSaving(false);
    }
  };

  const doneCount = fileEntries.filter((e) => e.status === "done").length;
  const errorCount = fileEntries.filter((e) => e.status === "error").length;
  const parsingCount = fileEntries.filter((e) => e.status === "parsing").length;
  const currentStoryObj = stories.find((s) => s.id === (selectedStoryId || storyId));

  return (
    <div className="space-y-5 max-w-4xl mx-auto pb-40">
      {/* 1. KHU VỰC TẢI LÊN (Chưa có file hoặc muốn nạp mới) */}
      {fileEntries.length === 0 ? (
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              addFiles(Array.from(e.dataTransfer.files));
            }
          }}
          className="p-10 sm:p-14 rounded-2xl border-2 border-dashed text-center cursor-pointer transition-all border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40 hover:border-zinc-400 dark:hover:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-900 block group"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                addFiles(Array.from(e.target.files));
                e.target.value = "";
              }
            }}
          />
          <div className="w-12 h-12 rounded-2xl bg-white dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center mx-auto mb-3 shadow-sm border border-zinc-200/80 dark:border-zinc-700 group-hover:scale-105 transition-transform">
            <Files className="w-6 h-6" />
          </div>
          <h3 className="text-sm sm:text-base font-bold text-zinc-900 dark:text-white">
            Kéo thả hoặc bấm để chọn tệp truyện
          </h3>
          <p className="text-xs text-zinc-500 mt-1 max-w-md mx-auto">
            Hỗ trợ nạp cùng lúc nhiều file <b>.PDF</b> · <b>.DOCX</b> · <b>.TXT</b> (Hệ thống tự động sắp xếp theo thứ tự chương)
          </p>
        </label>
      ) : (
        /* 2. THANH QUẢN LÝ TỆP NGUỒN VÀ CẤU HÌNH GỌN GÀNG */
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm p-3.5 text-xs space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Tóm tắt ngắn gọn */}
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-zinc-900 dark:text-white">
                    Đã đọc {doneCount}/{fileEntries.length} tệp
                  </span>
                  {parsingCount > 0 && (
                    <span className="text-blue-500 flex items-center gap-1 font-medium animate-pulse">
                      <RefreshCw className="w-3 h-3 animate-spin" /> Đang đọc {parsingCount} tệp...
                    </span>
                  )}
                  {errorCount > 0 && (
                    <span className="text-rose-500 font-medium">
                      ({errorCount} lỗi)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  aria-expanded={showFileDetail}
                  onClick={() => setShowFileDetail(!showFileDetail)}
                  className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-300 font-medium flex items-center gap-1 mt-0.5"
                >
                  {showFileDetail ? "Thu gọn danh sách tệp" : "Xem danh sách tệp"}
                  {showFileDetail ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              </div>
            </div>

            {/* Chế độ nạp & Các nút hành động nhanh */}
            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap justify-between sm:justify-end">
              {(storyId || targetMode === "existing" || selectedStoryId) && (
                <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-700 p-0.5 bg-zinc-100 dark:bg-zinc-800">
                  <button
                    type="button"
                    onClick={() => setReplaceExisting(false)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all ${
                      !replaceExisting
                        ? "bg-white dark:bg-zinc-700 text-emerald-600 dark:text-emerald-400 shadow-sm"
                        : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                    }`}
                    title="Gộp và cập nhật nội dung mới vào các chương trùng khớp"
                  >
                    Gộp & Cập nhật
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplaceExisting(true)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all ${
                      replaceExisting
                        ? "bg-rose-500 text-white shadow-sm"
                        : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                    }`}
                    title="Thay thế toàn bộ mục lục và chương cũ của truyện"
                  >
                    Ghi đè tất cả
                  </button>
                </div>
              )}

              {!isAnyParsing && (
                <label className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-medium transition-colors flex items-center gap-1 cursor-pointer">
                  <input
                    type="file"
                    accept=".pdf,.docx,.txt"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        addFiles(Array.from(e.target.files));
                        e.target.value = "";
                      }
                    }}
                  />
                  <Plus className="w-3.5 h-3.5" /> Thêm tệp
                </label>
              )}

              {selectedFileIds.size > 0 && !isAnyParsing && (
                <button
                  type="button"
                  onClick={removeSelectedFiles}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-300 font-semibold transition-colors flex items-center gap-1.5 shadow-sm"
                  title="Xóa các tệp đang được chọn"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa đã chọn ({selectedFileIds.size})</span>
                </button>
              )}

              <button
                type="button"
                onClick={removeAllFiles}
                className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 hover:text-rose-600 hover:border-rose-300 dark:text-zinc-400 dark:hover:text-rose-400 font-medium transition-colors flex items-center gap-1"
                title="Xóa toàn bộ các tệp đã nạp"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa hết</span>
              </button>
            </div>
          </div>

          {/* Chi tiết từng file (Thu gọn mặc định, hỗ trợ chọn multiple để xóa) */}
          {showFileDetail && (
            <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-2">
              {/* Toolbar thao tác chọn tệp */}
              <div className="flex items-center justify-between px-1 text-[11px] text-zinc-500">
                <label className="flex items-center gap-1.5 cursor-pointer hover:text-zinc-800 dark:hover:text-zinc-200 select-none">
                  <input
                    type="checkbox"
                    checked={fileEntries.length > 0 && selectedFileIds.size === fileEntries.length}
                    onChange={toggleSelectAllFiles}
                    className="w-3.5 h-3.5 rounded border-zinc-300 text-zinc-900 focus:ring-0 cursor-pointer"
                  />
                  <span className="font-medium">
                    {selectedFileIds.size === fileEntries.length && fileEntries.length > 0
                      ? "Bỏ chọn tất cả"
                      : `Chọn tất cả (${fileEntries.length} tệp)`}
                  </span>
                </label>
                <div className="flex items-center gap-2">
                  {selectedFileIds.size > 0 && (
                    <button
                      type="button"
                      onClick={removeSelectedFiles}
                      className="text-rose-600 dark:text-rose-400 hover:underline font-semibold flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      Xóa {selectedFileIds.size} tệp đã chọn
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={removeAllFiles}
                    className="text-zinc-400 hover:text-rose-500 transition-colors flex items-center gap-0.5"
                    title="Xóa toàn bộ tệp"
                  >
                    <Trash2 className="w-3 h-3" />
                    Xóa hết
                  </button>
                </div>
              </div>

              {/* Danh sách tệp kèm checkbox chọn multiple */}
              <div className="max-h-52 overflow-y-auto space-y-1 pr-0.5">
                {fileEntries.map((entry) => {
                  const isSelected = selectedFileIds.has(entry.id);
                  return (
                    <div
                      key={entry.id}
                      className={`px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-[11px] transition-colors ${
                        isSelected
                          ? "bg-rose-50/50 dark:bg-rose-950/25 border-rose-200 dark:border-rose-900/60"
                          : "bg-zinc-50 dark:bg-zinc-800/80 border-zinc-100 dark:border-zinc-700/60"
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectFile(entry.id)}
                          className="w-3.5 h-3.5 rounded border-zinc-300 text-zinc-900 focus:ring-0 cursor-pointer flex-shrink-0"
                        />
                        {entry.status === "done" && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />}
                        {entry.status === "parsing" && <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-500 flex-shrink-0" />}
                        {entry.status === "error" && <AlertCircle className="w-3.5 h-3.5 text-rose-500 flex-shrink-0" />}
                        <span
                          onClick={() => toggleSelectFile(entry.id)}
                          className="font-medium text-zinc-800 dark:text-zinc-200 truncate cursor-pointer hover:underline"
                        >
                          {entry.file.name}
                        </span>
                        {entry.result && (
                          <span className="text-zinc-400 flex-shrink-0">({entry.result.totalChapters} ch)</span>
                        )}
                      </div>
                      {!isAnyParsing && (
                        <button
                          type="button"
                          onClick={() => removeFile(entry.id)}
                          className="text-zinc-400 hover:text-rose-500 p-0.5 rounded transition-colors"
                          title="Xóa tệp này"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. KHU VỰC CẤU HÌNH (Chỉ hiện khi chưa có storyId đích) */}
      {parseResult && !storyId && (
        <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-sm space-y-3 text-xs">
          <div className="flex items-center p-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 w-fit font-semibold">
            <button
              type="button"
              onClick={() => setTargetMode("new")}
              className={`px-3 py-1.5 rounded-md transition-all ${
                targetMode === "new" ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white shadow-sm" : "text-zinc-500"
              }`}
            >
              Tạo truyện mới
            </button>
            <button
              type="button"
              onClick={() => setTargetMode("existing")}
              className={`px-3 py-1.5 rounded-md transition-all ${
                targetMode === "existing" ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white shadow-sm" : "text-zinc-500"
              }`}
            >
              Nạp vào truyện có sẵn ({stories.length})
            </button>
          </div>

          {targetMode === "new" ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">Tên truyện</label>
                <input
                  type="text"
                  value={newStoryTitle}
                  onChange={(e) => setNewStoryTitle(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-xs font-medium"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">Tác giả</label>
                <input
                  type="text"
                  value={newStoryAuthor}
                  onChange={(e) => setNewStoryAuthor(e.target.value)}
                  placeholder="Chưa rõ"
                  className="w-full px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">Thể loại</label>
                <select
                  value={newStoryGenre}
                  onChange={(e) => setNewStoryGenre(e.target.value as StoryGenre)}
                  className="w-full px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-xs font-medium"
                >
                  <option value="Huyền Huyễn">Huyền Huyễn</option>
                  <option value="Tiên Hiệp">Tiên Hiệp</option>
                  <option value="Khoa Huyễn">Khoa Huyễn</option>
                  <option value="Đô Thị">Đô Thị</option>
                  <option value="Dị Giới">Dị Giới</option>
                  <option value="Hệ Thống">Hệ Thống</option>
                  <option value="Ngôn Tình">Ngôn Tình</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">Ảnh bìa (URL)</label>
                <input
                  type="text"
                  value={newStoryCover.startsWith("data:") ? "" : newStoryCover}
                  onChange={(e) => setNewStoryCover(e.target.value)}
                  placeholder={newStoryCover.startsWith("data:") ? "Đã chọn tệp ảnh" : "URL ảnh bìa"}
                  className="w-full px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-xs"
                />
                <input
                  aria-label="Tệp ảnh bìa"
                  type="file"
                  accept="image/*"
                  disabled={preparingCover || isSaving}
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    if (file) void handleNewStoryCover(file);
                  }}
                  className="mt-1 w-full text-xs"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-2 pt-1">
              <select
                value={selectedStoryId}
                onChange={(e) => setSelectedStoryId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-xs font-medium"
              >
                <option value="">Chọn truyện</option>
                {stories.map((s) => (
                  <option key={s.id} value={s.id}>{s.title} ({s.volumes.filter((vol) => vol.id !== UNGROUPED_CHAPTERS_ID).length} mục lục)</option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* 4. CÁCH XẾP CHƯƠNG VÀ XEM TRƯỚC */}
      {parseResult && (
        <>
          <fieldset disabled={isSaving} className="min-w-0">
            <legend className="mb-2 font-bold text-sm text-zinc-900 dark:text-white">Cách xếp chương</legend>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {CHAPTER_GROUPING_OPTIONS.map(({ value, label }) => (
                <label
                  key={value}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium cursor-pointer ${chapterGrouping === value
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                    : "border-zinc-200 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                  }`}
                >
                  <input
                    type="radio"
                    name={chapterGroupingName}
                    value={value}
                    checked={chapterGrouping === value}
                    onChange={() => setChapterGrouping(value)}
                    className="h-4 w-4 shrink-0 accent-emerald-600"
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 py-1">
              <h4 className="font-bold text-sm text-zinc-900 dark:text-white">
                Xem trước chương
              </h4>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleAutoEnrichTitles}
                  className="text-xs text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white font-medium flex items-center gap-1 px-2 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
                  title="Tự động nhận diện tên vị diện theo cơ sở dữ liệu"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  <span>Nhận diện vị diện</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleExpandAll}
                  className="text-xs text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white font-medium px-2 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
                >
                  {allExpanded ? "Thu gọn hết" : "Mở rộng hết"}
                </button>
              </div>
            </div>

            {/* List Volumes */}
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden shadow-sm">
              {parseResult.volumes.map((volume) => {
                const isExpanded = !!expandedVolIds[volume.number];
                const isEditingThis = editingVolNumber === volume.number;
                const chapCount = volume.chapters.length;
                const minC = chapCount > 0 ? volume.chapters[0].number : 0;
                const maxC = chapCount > 0 ? volume.chapters[chapCount - 1].number : 0;

                return (
                  <div key={volume.number} className="text-xs">
                    <div className="py-2.5 px-3 flex items-center justify-between hover:bg-zinc-50 dark:hover:bg-zinc-800/50 select-none group transition-colors">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                        {/* STT */}
                        <span className="w-5 text-[11px] font-mono text-zinc-400 font-semibold flex-shrink-0">
                          #{volume.number}
                        </span>

                        {/* Inline edit or Title */}
                        {isEditingThis ? (
                          <div className="flex items-center gap-1.5 flex-1 max-w-md" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="text"
                              value={editingVolTitle}
                              onChange={(e) => setEditingVolTitle(e.target.value)}
                              className="px-2 py-1 rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-800 text-xs font-medium w-full"
                              autoFocus
                            />
                            <button onClick={() => handleSaveVolTitle(volume.number)} className="p-1 rounded bg-zinc-900 text-white dark:bg-white dark:text-zinc-900">
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={() => setEditingVolNumber(null)} className="p-1 rounded bg-zinc-200 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-300">
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 min-w-0">
                            {/* Dải chương */}
                            <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-mono text-[11px] font-semibold flex-shrink-0">
                              {getChapterVolumeScope(volume.title) ? "Phiên ngoại" : `Ch. ${minC}–${maxC}`}
                            </span>

                            {/* Tên mục lục */}
                            <span
                              onClick={() => toggleVolumeCollapse(volume.number)}
                              className="font-semibold text-zinc-900 dark:text-zinc-100 truncate cursor-pointer hover:underline"
                            >
                              {volume.title || `Mục lục ${volume.number}`}
                            </span>

                            <span className="text-[11px] text-zinc-400 flex-shrink-0">
                              ({chapCount} ch)
                            </span>

                            {/* Nút sửa */}
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setEditingVolNumber(volume.number); setEditingVolTitle(volume.title); }}
                              className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded transition-colors"
                              title="Sửa tên mục lục"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>

                            {/* Nút gộp lên */}
                            {volume.number > 1 && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); handleMergeWithPrevVolume(volume.number); }}
                                className="px-1.5 py-0.5 text-[10px] text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded opacity-0 group-hover:opacity-100 transition-opacity"
                                title="Gộp vào mục lục phía trước"
                              >
                                Gộp lên
                              </button>
                            )}

                            {/* Nút xóa */}
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handleDeleteVolume(volume.number); }}
                              className="p-1 text-zinc-400 hover:text-rose-500 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                              title="Xóa mục lục này"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Icon mở rộng */}
                      <button
                        type="button"
                        onClick={() => toggleVolumeCollapse(volume.number)}
                        className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 p-1 flex items-center justify-center transition-colors"
                      >
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>

                    {/* Danh sách chương bên trong khi mở rộng */}
                    {isExpanded && (
                      <div className="pl-8 pr-3 py-2 space-y-1 bg-zinc-50/50 dark:bg-zinc-800/30 border-t border-zinc-100 dark:border-zinc-800/60 max-h-60 overflow-y-auto">
                        {volume.chapters.map((chapter, idx) => (
                          <div
                            key={chapter.number + "-" + idx}
                            className="px-2 py-1 rounded flex items-center justify-between gap-2 hover:bg-white dark:hover:bg-zinc-800 transition-colors text-[11px]"
                          >
                            <span className="font-medium text-zinc-700 dark:text-zinc-300 truncate">
                              {chapter.title}
                            </span>
                            {idx > 0 && (
                              <button
                                type="button"
                                onClick={() => handleSplitVolumeAtChapter(volume.number, chapter.number)}
                                className="text-zinc-400 hover:text-zinc-900 dark:hover:text-white p-0.5"
                                title="Tách thành Mục lục mới từ chương này"
                              >
                                <Scissors className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 5. NÚT XÁC NHẬN NẠP DUY NHẤT & TIẾN TRÌNH NỔI CỐ ĐỊNH (FIXED FLOATING BOTTOM BAR) */}
          <div className="fixed bottom-4 left-0 right-0 max-w-4xl mx-auto px-4 z-50 pointer-events-none">
            <div
              className={`pointer-events-auto p-4 rounded-2xl shadow-2xl transition-all duration-300 relative overflow-hidden backdrop-blur-md border ${
                isSaving || savingProgress.active
                  ? "bg-zinc-950 text-white border-emerald-500/50 ring-2 ring-emerald-500/25 shadow-emerald-950/50"
                  : "bg-zinc-950/95 text-white border-zinc-800 shadow-xl ring-1 ring-zinc-700/50"
              }`}
            >
              {/* Progress Line Track - Chỉ hiện khi đang lưu */}
              {(isSaving || savingProgress.active) && (
                <div className="absolute top-0 left-0 right-0 h-1.5 bg-zinc-800/80 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-300 transition-all duration-300 ease-out"
                    style={{
                      width: `${Math.max(5, savingProgress.percent)}%`,
                    }}
                  />
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                {/* Left section: Status & Details */}
                <div className="text-xs min-w-0 flex items-center gap-3">
                  {isSaving || savingProgress.active || savingProgress.isSuccess ? (
                    savingProgress.isSuccess ? (
                      <div className="w-10 h-10 rounded-xl bg-emerald-500 text-white flex items-center justify-center flex-shrink-0 animate-in zoom-in-75 shadow-md shadow-emerald-500/30">
                        <Check className="w-5 h-5 stroke-[2.5]" />
                      </div>
                    ) : (
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center flex-shrink-0 border border-emerald-500/30">
                        <RefreshCw className="w-5 h-5 animate-spin" />
                      </div>
                    )
                  ) : (
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center flex-shrink-0 border border-emerald-500/20">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                  )}

                  <div className="min-w-0">
                    {isSaving || savingProgress.active || savingProgress.isSuccess ? (
                      <div>
                        <div className="font-bold text-sm flex items-center gap-2">
                          <span className={savingProgress.isSuccess ? "text-emerald-400" : "text-white"}>
                            {savingProgress.isSuccess
                              ? `Đã nạp ${savingProgress.totalChapters} chương`
                              : `Đang nạp ${savingProgress.totalChapters} chương...`}
                          </span>
                        </div>
                        <p className="text-emerald-400/90 text-xs mt-0.5 truncate font-medium">
                          {savingProgress.message || "Đang đồng bộ dữ liệu vào hệ thống..."}
                        </p>
                      </div>
                    ) : (
                      <div>
                        <div aria-live="polite" aria-atomic="true">
                          <p className="font-bold text-sm text-white">
                            Sẽ lưu {savedVolumeCount} mục lục và {ungroupedChapterCount} chương lẻ
                          </p>
                          {groupedChapterCount > 0 && (
                            <p className="text-zinc-300 text-xs mt-0.5">
                              {groupedChapterCount} chương trong mục lục
                            </p>
                          )}
                        </div>
                        <p className="text-zinc-400 text-xs mt-0.5 truncate">
                          {targetMode === "new" ? (
                            "Tạo truyện mới trên hệ thống"
                          ) : !replaceExisting ? (
                            `Chế độ: Gộp & Cập nhật nội dung mới vào "${currentStoryObj?.title || "truyện"}"`
                          ) : (
                            `Chế độ: Ghi đè toàn bộ "${currentStoryObj?.title || "truyện"}"`
                          )}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right section: Button & Live Percentage */}
                <div className="flex items-center gap-3 justify-end flex-shrink-0">
                  {/* Big Live Monospace Percentage - Chỉ hiện khi đang chạy hoặc hoàn tất */}
                  {(isSaving || savingProgress.active || savingProgress.isSuccess) && (
                    <div className="text-right">
                      <span className="text-[10px] text-zinc-400 uppercase tracking-wider block font-semibold">
                        Tiến trình
                      </span>
                      <span className="text-2xl font-black font-mono text-emerald-400 tracking-tight leading-none drop-shadow">
                        {savingProgress.percent}%
                      </span>
                    </div>
                  )}

                  {/* Nút bấm duy nhất trên toàn màn hình */}
                  {savingProgress.isSuccess ? (
                    <button
                      type="button"
                      onClick={() => onSuccess?.(savedStoryId)}
                      className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-lg shadow-emerald-500/30 animate-in zoom-in-95 cursor-pointer"
                    >
                      <Check className="w-4 h-4 stroke-[3]" /> Xem truyện &rarr;
                    </button>
                  ) : isSaving ? (
                    <div className="px-4 py-2.5 rounded-xl bg-zinc-900 border border-emerald-500/40 text-emerald-300 font-bold text-xs uppercase tracking-wider flex items-center gap-2 shadow-inner">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                      Đang nạp ({savingProgress.percent}%)...
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleConfirmImport}
                      disabled={isSaving || preparingCover}
                      className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/25 flex-shrink-0 cursor-pointer"
                    >
                      <ArrowRight className="w-4 h-4" /> Xác nhận nạp vào truyện
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Subtle focus backdrop when saving */}
      {(isSaving || savingProgress.active) && (
        <div className="fixed inset-0 bg-black/20 backdrop-blur-[1px] pointer-events-none z-30 animate-in fade-in duration-200" />
      )}
    </div>
  );
};
