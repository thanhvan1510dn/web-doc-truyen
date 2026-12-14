import React, { useState, useEffect } from "react";
import { Story, ReaderSettings } from "./types/story";
import { useLocalStorage } from "./hooks/useLocalStorage";
import { Navbar } from "./components/layout/Navbar";
import { HomeView } from "./views/HomeView";
import { StoryDetailView } from "./views/StoryDetailView";
import { PrivateStoryDetailView } from "./views/PrivateStoryDetailView";
import { ReaderView } from "./views/ReaderView";
import { ReadingGate } from "./components/reader/ReadingGate";
import { ToastProvider } from "./components/common/Toast";
import { AdminLayout, AdminTab } from "./components/admin/AdminLayout";
import { AdminAnalyticsView } from "./components/admin/AdminAnalyticsView";
import { AdminStoryListView } from "./components/admin/AdminStoryListView";
import { AdminStoryDetailView } from "./components/admin/AdminStoryDetailView";
import { AdminPDFUploadStudio } from "./components/admin/AdminPDFUploadStudio";
import { AdminLoginModal } from "./components/admin/AdminLoginModal";
import { authApi, storyApi } from "./api";

const DEFAULT_SETTINGS: ReaderSettings = {
  fontSize: 18,
  fontFamily: "sans",
  lineHeight: "normal",
  readerWidth: "medium",
  textAlign: "left",
  theme: "light",
  autoScrollSpeed: 0,
};

export const AppContent: React.FC = () => {
  // Mode: "user" or "admin"
  const [appMode, setAppMode] = useState<"user" | "admin">("user");
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  // User Views: "home" | "story-detail" | "reader"
  const [userView, setUserView] = useState<"home" | "story-detail" | "reader">("home");
  const [activeStoryId, setActiveStoryId] = useState<string>("");
  const [activeChapterId, setActiveChapterId] = useState<string>("");

  // Admin Views: "dashboard" | "stories" | "upload" | "story-details"
  const [adminTab, setAdminTab] = useState<AdminTab>("dashboard");
  const [adminSelectedStoryId, setAdminSelectedStoryId] = useState<string>("");
  const [adminDetailInitialTab, setAdminDetailInitialTab] = useState<"chapters" | "pdf-upload" | "manual-upload">("chapters");
  const openAdminStory = (storyId: string) => {
    setAdminSelectedStoryId(storyId);
    setAdminDetailInitialTab("chapters");
    setAdminTab("story-details");
  };

  // Stories list for user web (only active stories)
  const [stories, setStories] = useState<Story[]>([]);
  const [storiesLoaded, setStoriesLoaded] = useState(false);
  const [privateStoryIds, setPrivateStoryIds] = useLocalStorage<string[]>("novels_private_story_ids_v1", []);

  // Reader Settings in localStorage
  const [readerSettings, setReaderSettings] = useLocalStorage<ReaderSettings>(
    "novels_reader_settings",
    DEFAULT_SETTINGS
  );

  // Load user web stories
  const loadUserStories = async () => {
    const res = await storyApi.getStories({ includeInactive: false });
    if (res.success) {
      setStories(res.data);
    }
    setStoriesLoaded(true);
  };

  useEffect(() => {
    // Parse URL query parameters if navigated from Admin (e.g. ?story=...&chapter=...)
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const storyParam = params.get("story");
      const chapterParam = params.get("chapter");
      if (storyParam && chapterParam) {
        setActiveStoryId(storyParam);
        setActiveChapterId(chapterParam);
        setUserView("reader");
      } else if (storyParam) {
        setActiveStoryId(storyParam);
        setUserView("story-detail");
      }
    }

    loadUserStories();
    const unsub = storyApi.subscribe(() => {
      loadUserStories();
    });
    return () => unsub();
  }, []);

  // Global Theme Sync
  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;

    body.classList.remove("theme-light", "theme-dark", "theme-sepia", "theme-midnight");
    body.classList.add(`theme-${readerSettings.theme}`);

    if (readerSettings.theme === "dark" || readerSettings.theme === "midnight") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [readerSettings.theme]);

  // Active story for user view
  const activeStory = stories.find((s) => s.id === activeStoryId);
  const DetailView = activeStory?.privateReading ? PrivateStoryDetailView : StoryDetailView;
  const activeChapterLock = activeStory?.volumes.flatMap((volume) => volume.chapters)
    .find((chapter) => chapter.id === activeChapterId)?.readingLock;

  const rememberPrivateStory = () => {
    if (!activeStory?.privateReading || activeStory.listedWhileLocked) return;
    const id = activeStory.id;
    setPrivateStoryIds((previous) => {
      const ids = Array.isArray(previous) ? previous : [];
      return ids.includes(id) ? ids : [...ids, id];
    });
  };

  const handleNavigateHome = () => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("story") || url.searchParams.has("chapter")) {
      url.searchParams.delete("story");
      url.searchParams.delete("chapter");
      window.history.replaceState(window.history.state, "", url);
    }
    setUserView("home");
  };

  const handleSelectStory = (storyId: string) => {
    setActiveStoryId(storyId);
    setUserView("story-detail");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleReadDirect = (storyId: string, chapterId: string) => {
    setActiveStoryId(storyId);
    setActiveChapterId(chapterId);
    setUserView("reader");
  };

  const handleUpdateReaderSettings = (newSettings: Partial<ReaderSettings>) => {
    setReaderSettings((prev) => ({ ...prev, ...newSettings }));
  };

  // Request to open Admin (checks authentication first)
  const handleOpenAdmin = (tab: AdminTab = "dashboard") => {
    setAdminTab(tab);
    if (authApi.isAuthenticated()) {
      setAppMode("admin");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      setLoginModalOpen(true);
    }
  };

  // Switch to User Web
  const handleOpenUserWeb = (storyId?: string, chapterId?: string) => {
    setAppMode("user");
    if (storyId && chapterId) {
      setActiveStoryId(storyId);
      setActiveChapterId(chapterId);
      setUserView("reader");
    } else if (storyId) {
      setActiveStoryId(storyId);
      setUserView("story-detail");
    } else {
      setUserView("home");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Handle Logout from Admin
  const handleAdminLogout = () => {
    setAppMode("user");
    setUserView("home");
  };

  // Render Admin Portal
  if (appMode === "admin") {
    return (
      <>
        <AdminLayout
          activeTab={adminTab}
          onTabChange={(tab) => setAdminTab(tab)}
          onNavigateToUserWeb={() => handleOpenUserWeb()}
          onLogout={handleAdminLogout}
        >
          {adminTab === "dashboard" && (
            <AdminAnalyticsView
              onSelectStory={(storyId) => {
                setAdminSelectedStoryId(storyId);
                setAdminTab("story-details");
              }}
              onNavigateTab={(tab) => setAdminTab(tab as AdminTab)}
            />
          )}

          {adminTab === "stories" && (
            <AdminStoryListView
              onImportNewStory={() => setAdminTab("upload")}
              onSelectStoryForUpload={(storyId) => {
                setAdminSelectedStoryId(storyId);
                setAdminDetailInitialTab("pdf-upload");
                setAdminTab("story-details");
              }}
              onSelectStoryForDetails={(storyId) => {
                setAdminSelectedStoryId(storyId);
                setAdminDetailInitialTab("chapters");
                setAdminTab("story-details");
              }}
              onPreviewOnUserWeb={(storyId) => {
                handleOpenUserWeb(storyId);
              }}
            />
          )}

          {adminTab === "upload" && <AdminPDFUploadStudio onSuccess={openAdminStory} />}

          {adminTab === "story-details" && (
            <AdminStoryDetailView
              key={adminSelectedStoryId}
              storyId={adminSelectedStoryId}
              initialTab={adminDetailInitialTab}
              onBack={() => setAdminTab("stories")}
              onOpenStory={openAdminStory}
              onReadChapterOnWeb={(storyId, chapterId) => {
                handleOpenUserWeb(storyId, chapterId);
              }}
            />
          )}
        </AdminLayout>
      </>
    );
  }

  // Render User Web Reader
  return (
    <div
      className={`min-h-screen flex flex-col font-sans transition-colors ${
        readerSettings.theme === "dark"
          ? "bg-slate-900 text-slate-100"
          : readerSettings.theme === "sepia"
          ? "bg-[#faf6eb] text-[#4a3828]"
          : readerSettings.theme === "midnight"
          ? "bg-[#0a0f1d] text-slate-100"
          : "bg-gray-50 text-gray-900"
      }`}
    >
      {/* Top Navbar */}
      {userView !== "reader" && (
        <Navbar
          currentView={userView}
          onNavigateHome={handleNavigateHome}
          onNavigateAdmin={() => handleOpenAdmin("dashboard")}
          theme={readerSettings.theme}
          onThemeChange={(theme) => handleUpdateReaderSettings({ theme })}
        />
      )}

      {/* Main Content */}
      <div className="flex-1">
        {userView === "home" && (
          <HomeView
            stories={stories.filter((story) =>
              !story.privateReading || story.listedWhileLocked ||
              (Array.isArray(privateStoryIds) && privateStoryIds.includes(story.id))
            )}
            onSelectStory={handleSelectStory}
            onReadDirect={handleReadDirect}
          />
        )}

        {userView === "story-detail" && activeStory && (
          <DetailView
            key={activeStory.id}
            story={activeStory}
            onBack={handleNavigateHome}
            onStoryUnlock={rememberPrivateStory}
            onReadChapter={(chapterId) => handleReadDirect(activeStory.id, chapterId)}
          />
        )}

        {userView === "reader" && activeStory && (
          <ReadingGate storyLock={activeStory.readingLock} chapterLock={activeChapterLock}
            changing={!!activeStory.readingChange || (!!activeStory.privateReading && !activeStory.readingLock)}
            onStoryUnlock={rememberPrivateStory}
            onBack={() => setUserView("story-detail")}>
            <ReaderView
              key={activeStory.id}
              story={activeStory}
              chapterId={activeChapterId}
              onNavigateChapter={(chapId) => {
                setActiveChapterId(chapId);
                try {
                  window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
                } catch {
                  window.scrollTo(0, 0);
                }
                if (document.documentElement) document.documentElement.scrollTop = 0;
                if (document.body) document.body.scrollTop = 0;
              }}
              onBackToStory={() => setUserView("story-detail")}
              settings={readerSettings}
              onUpdateSettings={handleUpdateReaderSettings}
            />
          </ReadingGate>
        )}
        {userView !== "home" && !activeStory && (
          <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center space-y-3">
            <p className="text-sm font-medium">
              {storiesLoaded ? "Không tìm thấy truyện này." : "Đang tải dữ liệu truyện..."}
            </p>
            {storiesLoaded && (
                <button type="button" className="text-sm underline" onClick={handleNavigateHome}>
                Về trang chủ
              </button>
            )}
          </div>
        )}
      </div>

      {/* Admin Login Modal */}
      <AdminLoginModal
        isOpen={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
        onLoginSuccess={() => {
          setAppMode("admin");
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <ToastProvider>
      <AppContent />
    </ToastProvider>
  );
};

export default App;
