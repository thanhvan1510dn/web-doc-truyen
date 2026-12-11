import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import type { Chapter, Story } from "../../types/story";
import { createReadingLock, hasReadingKey, unlockReading } from "../../services/readingProtection";
import { changeChapterReadingLock, changeStoryReadingLock } from "../../services/readingLockStore";
import { useToast } from "../common/Toast";

interface Props {
  story: Story;
  chapter?: Chapter;
  onClose: () => void;
  onSaved: () => void;
}

export function AdminReadingLockModal({ story, chapter, onClose, onSaved }: Props) {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [storyPassword, setStoryPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const lock = chapter ? chapter.readingLock : story.readingLock;
  const pending = chapter ? undefined : story.readingChange;
  const label = chapter ? "chương" : "truyện";
  const needsStoryPassword = !!chapter && !hasReadingKey(story.readingLock);
  const needsCurrentPassword = !hasReadingKey(lock);
  const needsNewPassword = pending ? !!pending.next && !hasReadingKey(pending.next) : true;

  const submit = async (operation: "save" | "remove" | "unlock") => {
    setError("");
    setBusy(true);
    try {
      if (needsStoryPassword && story.readingLock) await unlockReading(story.readingLock, storyPassword);
      if (lock && (needsCurrentPassword || current)) await unlockReading(lock, current);

      if (operation === "unlock") {
        toast.success(`Đã mở khóa ${label} trong phiên này.`);
        onClose();
        return;
      }

      let next = pending?.next ?? undefined;
      if (pending) {
        if (next && !hasReadingKey(next)) await unlockReading(next, nextPassword);
      } else if (operation === "save") {
        next = await createReadingLock(nextPassword);
      }

      if (chapter) {
        await changeChapterReadingLock(story.id, chapter.id, lock?.id, next);
      } else {
        await changeStoryReadingLock(story.id, lock?.id, next, (done, total) => setProgress(`Đã xử lý ${done}/${total} chương`));
      }

      toast.success(next ? `Đã lưu mật khẩu ${label}.` : `Đã gỡ mật khẩu ${label}.`);
      onSaved();
      onClose();
    } catch (err) {
      onSaved();
      setError(err instanceof Error ? err.message : "Không thể cập nhật mật khẩu.");
    } finally {
      setBusy(false);
    }
  };

  const fieldClass = "mt-1 block w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900";
  const buttonClass = "rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50";
  const primaryClass = "rounded-lg bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-black disabled:opacity-50";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      role="dialog" aria-modal="true" aria-labelledby="reading-lock-title">
      <form className="w-full max-w-md space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl"
        onSubmit={(event) => { event.preventDefault(); void submit("save"); }}>
        <h2 id="reading-lock-title" className="flex items-center gap-2 text-base font-bold text-zinc-900">
          <LockKeyhole className="h-4 w-4" /> Mật khẩu {label}
        </h2>
        <p className="text-sm text-zinc-600">{chapter?.title || story.title}</p>
        {pending && <p className="text-sm text-amber-800">Lần cập nhật trước chưa hoàn tất. Nhập mật khẩu để tiếp tục.</p>}
        <fieldset disabled={busy} className="space-y-3">
          {needsStoryPassword && (
            <label className="block text-sm font-medium text-zinc-800">
              Mật khẩu truyện
              <input type="password" autoComplete="current-password" autoFocus value={storyPassword}
                onChange={(e) => setStoryPassword(e.target.value)} className={fieldClass} />
            </label>
          )}
          {needsCurrentPassword && (
            <label className="block text-sm font-medium text-zinc-800">
              Mật khẩu {label} hiện tại
              <input type="password" autoComplete="current-password" autoFocus={!needsStoryPassword} value={current}
                onChange={(e) => setCurrent(e.target.value)} className={fieldClass} />
            </label>
          )}
          {needsNewPassword && (
            <label className="block text-sm font-medium text-zinc-800">
              {pending ? "Mật khẩu đã chọn cho lần cập nhật" : "Mật khẩu mới"}
              <input type="password" autoComplete="new-password" maxLength={256}
                autoFocus={!needsCurrentPassword && !needsStoryPassword} value={nextPassword}
                onChange={(e) => setNextPassword(e.target.value)} className={fieldClass} />
              {!pending && <span className="mt-1 block text-xs text-zinc-500">Ít nhất 8 ký tự.</span>}
            </label>
          )}
        </fieldset>
        {busy && <p role="status" className="text-sm text-zinc-600">{progress || "Đang cập nhật mật khẩu..."}</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className={buttonClass}>Đóng</button>
          {!pending && lock && (
            <>
              {needsCurrentPassword && <button type="button" disabled={busy} className={buttonClass} onClick={() => void submit("unlock")}>Mở khóa</button>}
              <button type="button" disabled={busy} className={buttonClass} onClick={() => void submit("remove")}>Gỡ mật khẩu</button>
            </>
          )}
          <button type="submit" disabled={busy} className={primaryClass}>
            {pending ? "Tiếp tục" : "Lưu mật khẩu"}
          </button>
        </div>
      </form>
    </div>
  );
}
