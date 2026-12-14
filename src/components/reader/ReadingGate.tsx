import React, { useState } from "react";
import { LockKeyhole } from "lucide-react";
import { hasReadingKey, type ReadingLock, unlockReading } from "../../services/readingProtection";

interface Props {
  storyLock?: ReadingLock;
  chapterLock?: ReadingLock;
  changing?: boolean;
  onBack?: () => void;
  onStoryUnlock?: () => void;
  children: React.ReactNode;
}

function PasswordPrompt({ lock, title, onUnlock, onBack }: {
  lock: ReadingLock;
  title: string;
  onUnlock: () => void;
  onBack?: () => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <form className="mx-auto max-w-sm space-y-4 px-4 py-10" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      setError("");
      try {
        await unlockReading(lock, password);
        onUnlock();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Không mở khóa được.");
      } finally {
        setBusy(false);
      }
    }}>
      <h2 className="flex items-center gap-2 text-lg font-bold"><LockKeyhole className="h-5 w-5" />{title}</h2>
      <label className="block text-sm">
        Mật khẩu
        <input className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-zinc-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          type="password" autoComplete="current-password" maxLength={256} required value={password}
          onChange={(event) => setPassword(event.target.value)} disabled={busy} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="flex items-center gap-4">
        <button type="submit" disabled={busy}
          className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">
          {busy ? "Đang mở..." : "Mở khóa"}
        </button>
        {onBack && <button type="button" className="text-sm underline" onClick={onBack}>Về trang truyện</button>}
      </div>
    </form>
  );
}

export function ReadingGate({ storyLock, chapterLock, changing, children, onBack, onStoryUnlock }: Props) {
  const [, refresh] = useState(0);
  if (changing) {
    return <div className="px-4 py-10 text-center">
      <p role="status">Mật khẩu truyện đang được cập nhật.</p>
      {onBack && <button type="button" className="mt-3 text-sm underline" onClick={onBack}>Về trang truyện</button>}
    </div>;
  }
  const lock = !hasReadingKey(storyLock) ? storyLock : !hasReadingKey(chapterLock) ? chapterLock : undefined;
  if (!lock) return <>{children}</>;
  const unlockingStory = lock === storyLock;
  return <PasswordPrompt key={lock.id} lock={lock} title={unlockingStory ? "Mở khóa truyện" : "Mở khóa chương"}
    onUnlock={() => {
      if (unlockingStory) onStoryUnlock?.();
      refresh((value) => value + 1);
    }} onBack={onBack} />;
}
