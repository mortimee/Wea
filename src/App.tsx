import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Film,
  FolderOpen,
  Image as ImageIcon,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Smartphone,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppView,
  ChatAttachment,
  ChatMessage,
  Conversation,
  EditPlan,
  LibraryItem,
} from './types';
import { ChatView } from './components/ChatView';
import { PhotoStudio } from './components/PhotoStudio';
import { VideoStudio } from './components/VideoStudio';
import { LibraryView } from './components/LibraryView';

const STORAGE_CONV_KEY = 'lops_ai_conversations_v1';
const STORAGE_LIB_KEY = 'lops_ai_library_v1';
const STORAGE_THEME_KEY = 'lops_ai_theme_v1';

function createConversation(): Conversation {
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New chat',
    updatedAt: Date.now(),
    messages: [],
  };
}

function loadSavedConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_CONV_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Conversation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSavedLibrary(): LibraryItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_LIB_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LibraryItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    if (saved === 'light') return false;
    return true;
  });

  const [view, setView] = useState<AppView>('chat');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [showApkInfo, setShowApkInfo] = useState<boolean>(false);

  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const loaded = loadSavedConversations();
    return loaded.length > 0 ? loaded : [createConversation()];
  });

  const [activeConvId, setActiveConvId] = useState<string>(() => {
    const loaded = loadSavedConversations();
    return loaded[0]?.id ?? '';
  });

  const [library, setLibrary] = useState<LibraryItem[]>(() => loadSavedLibrary());

  const [studioPhoto, setStudioPhoto] = useState<{ url: string; name: string; plan?: EditPlan } | null>(null);
  const [studioVideo, setStudioVideo] = useState<{ url: string; name: string; plan?: EditPlan } | null>(null);

  const [isStreaming, setIsStreaming] = useState(false);
  const [generatingPlanMsgId, setGeneratingPlanMsgId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Ensure activeConvId points to a valid conversation
  useEffect(() => {
    if (!conversations.some((c) => c.id === activeConvId)) {
      setActiveConvId(conversations[0]?.id ?? '');
    }
  }, [conversations, activeConvId]);

  // Apply dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem(STORAGE_THEME_KEY, darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // Persist conversations (stripping ephemeral blob URLs & raw base64 blobs)
  useEffect(() => {
    try {
      const compact = conversations.slice(0, 30).map((c) => ({
        ...c,
        messages: c.messages.slice(-40).map((m) => ({
          ...m,
          attachments: m.attachments?.map((a) => ({
            id: a.id,
            kind: a.kind,
            name: a.name,
            mimeType: a.mimeType,
            previewUrl: a.kind === 'image' && a.previewUrl.startsWith('data:') && a.previewUrl.length < 300_000
              ? a.previewUrl
              : '',
            duration: a.duration,
          })),
        })),
      }));
      localStorage.setItem(STORAGE_CONV_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [conversations]);

  // Persist library
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LIB_KEY, JSON.stringify(library.slice(0, 20)));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [library]);

  const activeConversation =
    conversations.find((c) => c.id === activeConvId) ?? conversations[0];

  const handleNewChat = () => {
    if (isStreaming) {
      abortRef.current?.abort();
      setIsStreaming(false);
    }
    const next = createConversation();
    setConversations((prev) => [next, ...prev]);
    setActiveConvId(next.id);
    setView('chat');
    setSidebarOpen(false);
  };

  const handleDeleteConversation = (id: string) => {
    setConversations((prev) => {
      const filtered = prev.filter((c) => c.id !== id);
      if (filtered.length === 0) return [createConversation()];
      return filtered;
    });
  };

  const updateConversationMessages = useCallback(
    (convId: string, updater: (msgs: ChatMessage[]) => ChatMessage[], newTitle?: string) => {
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          return {
            ...c,
            title: newTitle ?? c.title,
            updatedAt: Date.now(),
            messages: updater(c.messages),
          };
        })
      );
    },
    []
  );

  const handleSendMessage = async (text: string, attachments: ChatAttachment[]) => {
    if (!activeConversation || isStreaming) return;
    const convId = activeConversation.id;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
      createdAt: Date.now(),
      attachments,
    };

    const assistantId = `a-${Date.now() + 1}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      createdAt: Date.now(),
    };

    const derivedTitle =
      activeConversation.messages.length === 0
        ? (text || attachments[0]?.name || 'New chat').slice(0, 38)
        : undefined;

    const payloadMessages = [...activeConversation.messages, userMsg].map((m) => ({
      role: m.role,
      text: m.text,
      attachments: m.attachments
        ?.filter((a) => a.base64Data)
        .map((a) => ({
          kind: a.kind,
          mimeType: a.kind === 'video' ? 'image/jpeg' : a.mimeType,
          data: a.base64Data,
          name: a.name,
        })),
    }));

    updateConversationMessages(
      convId,
      (msgs) => [...msgs, userMsg, assistantMsg],
      derivedTitle
    );

    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: payloadMessages, mode: view }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Request failed (${response.status})`);
      }

      if (!response.body) {
        throw new Error('Streaming response unavailable.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';

        for (const chunk of parts) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          const rawJson = line.slice(5).trim();
          if (!rawJson) continue;
          const event = JSON.parse(rawJson) as {
            type: 'delta' | 'done' | 'error';
            text?: string;
            message?: string;
          };

          if (event.type === 'delta' && event.text) {
            accumulated += event.text;
            updateConversationMessages(convId, (msgs) =>
              msgs.map((m) => (m.id === assistantId ? { ...m, text: accumulated } : m))
            );
          } else if (event.type === 'error') {
            throw new Error(event.message || 'Generation error.');
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Unable to reach lops Ai right now.';
      updateConversationMessages(convId, (msgs) =>
        msgs.map((m) => (m.id === assistantId ? { ...m, text: message, error: true } : m))
      );
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
  };

  const handleGenerateEditPlanForMessage = async (
    msgId: string,
    prompt: string,
    attachment: ChatAttachment
  ) => {
    if (!activeConversation) return;
    setGeneratingPlanMsgId(msgId);
    const convId = activeConversation.id;

    try {
      const res = await fetch('/api/edit-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          mediaType: attachment.kind === 'video' ? 'video' : 'photo',
          videoDuration: attachment.duration || 10,
          image: attachment.base64Data
            ? {
                data: attachment.base64Data,
                mimeType: attachment.kind === 'video' ? 'image/jpeg' : attachment.mimeType,
              }
            : undefined,
        }),
      });
      const data = (await res.json()) as { plan?: EditPlan; error?: string };
      if (!res.ok || !data.plan) {
        throw new Error(data.error || 'Could not generate edit plan.');
      }

      const planMsg: ChatMessage = {
        id: `plan-${Date.now()}`,
        role: 'assistant',
        text: `I prepared a **${data.plan.presetName}** edit for **${attachment.name}**. Review the settings below and click **Apply in Studio** to preview and export.`,
        createdAt: Date.now(),
        editPlan: data.plan,
        targetMedia: {
          kind: attachment.kind,
          name: attachment.name,
          url: attachment.previewUrl,
        },
      };

      updateConversationMessages(convId, (msgs) => [...msgs, planMsg]);
    } catch (err) {
      updateConversationMessages(convId, (msgs) => [
        ...msgs,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to create auto-edit preset.',
          createdAt: Date.now(),
          error: true,
        },
      ]);
    } finally {
      setGeneratingPlanMsgId(null);
    }
  };

  const handleOpenPhotoInStudio = (url: string, name: string, plan?: EditPlan) => {
    setStudioPhoto({ url, name, plan });
    setView('photo');
    setSidebarOpen(false);
  };

  const handleOpenVideoInStudio = (url: string, name: string, plan?: EditPlan) => {
    setStudioVideo({ url, name, plan });
    setView('video');
    setSidebarOpen(false);
  };

  const handleSaveToLibrary = (item: LibraryItem) => {
    setLibrary((prev) => [item, ...prev].slice(0, 20));
  };

  const navItems: Array<{ id: AppView; label: string; icon: typeof MessageSquare }> = [
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'photo', label: 'Photo Studio', icon: ImageIcon },
    { id: 'video', label: 'Video Studio', icon: Film },
    { id: 'library', label: 'Library', icon: FolderOpen },
  ];

  const viewTitle =
    view === 'chat'
      ? activeConversation?.title || 'Chat'
      : view === 'photo'
      ? 'Photo Studio'
      : view === 'video'
      ? 'Video Studio'
      : 'Library';

  return (
    <div className="flex h-full w-full overflow-hidden bg-[#F7F8FA] text-[#111827] dark:bg-[#0B0D10] dark:text-[#F4F5F7]">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-200 dark:border-white/8 dark:bg-[#111419] lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-white/8">
          <button
            type="button"
            onClick={() => setView('chat')}
            className="text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0 dark:text-white"
          >
            lops Ai
          </button>
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-3">
          <button
            type="button"
            onClick={handleNewChat}
            className="flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-100 dark:border-white/10 dark:bg-[#1A1E24] dark:text-white dark:hover:bg-[#222730]"
          >
            <Plus className="h-4 w-4" />
            New chat
          </button>
        </div>

        {/* Workspace Modes */}
        <nav className="space-y-0.5 px-3 pb-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setView(item.id);
                  setSidebarOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-blue-600/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Chat History */}
        <div className="flex-1 overflow-y-auto border-t border-slate-200 px-3 py-3 dark:border-white/8">
          <p className="mb-2 px-2 text-xs font-medium text-slate-400 dark:text-slate-500">
            Recent chats
          </p>
          <div className="space-y-0.5">
            {conversations.map((conv) => {
              const active = view === 'chat' && conv.id === activeConvId;
              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between rounded-lg px-2 py-1.5 text-sm transition-colors ${
                    active
                      ? 'bg-slate-100 font-medium text-slate-950 dark:bg-white/10 dark:text-white'
                      : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-white/5'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveConvId(conv.id);
                      setView('chat');
                      setSidebarOpen(false);
                    }}
                    className="min-w-0 flex-1 truncate text-left"
                  >
                    {conv.title || 'New chat'}
                  </button>
                  <button
                    type="button"
                    aria-label="Delete chat"
                    onClick={() => handleDeleteConversation(conv.id)}
                    className="ml-1 hidden rounded p-1 text-slate-400 hover:text-red-500 group-hover:inline-flex"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Controls */}
        <div className="border-t border-slate-200 p-3 dark:border-white/8">
          <button
            type="button"
            onClick={() => setShowApkInfo(true)}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white"
          >
            <Smartphone className="h-4 w-4 shrink-0" />
            <span className="truncate">Android Debug APK Setup</span>
          </button>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white"
          >
            {darkMode ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
            <span>{darkMode ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Single-Row Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 dark:border-white/8 dark:bg-[#111419]">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open sidebar"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-white/10"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h2 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
              {viewTitle}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#1A1E24]">
            {navItems.slice(0, 3).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  view === item.id
                    ? 'bg-white text-slate-950 shadow-sm dark:bg-[#2B313C] dark:text-white'
                    : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {item.id === 'photo' ? 'Photo' : item.id === 'video' ? 'Video' : 'Chat'}
              </button>
            ))}
          </div>
        </header>

        {/* Active View */}
        <main className="min-h-0 flex-1">
          {view === 'chat' && (
            <ChatView
              messages={activeConversation?.messages ?? []}
              isStreaming={isStreaming}
              onSendMessage={handleSendMessage}
              onStopStreaming={handleStopStreaming}
              onOpenPhotoInStudio={handleOpenPhotoInStudio}
              onOpenVideoInStudio={handleOpenVideoInStudio}
              onGenerateEditPlanForMessage={handleGenerateEditPlanForMessage}
              generatingPlanMsgId={generatingPlanMsgId}
            />
          )}
          {view === 'photo' && (
            <PhotoStudio
              initialPhoto={studioPhoto}
              onSaveToLibrary={handleSaveToLibrary}
            />
          )}
          {view === 'video' && (
            <VideoStudio
              initialVideo={studioVideo}
              onSaveToLibrary={handleSaveToLibrary}
            />
          )}
          {view === 'library' && (
            <LibraryView
              items={library}
              onEditPhoto={(url, name) => handleOpenPhotoInStudio(url, name)}
              onDeleteItem={(id) => setLibrary((prev) => prev.filter((i) => i.id !== id))}
              onOpenPhotoStudio={() => setView('photo')}
            />
          )}
        </main>
      </div>

      {/* Android Debug APK Workflow Guide Modal */}
      {showApkInfo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setShowApkInfo(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#13161B]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h3 className="text-lg font-bold text-slate-950 dark:text-white">
                Build Android Debug APK
              </h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowApkInfo(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              A ready-to-run Capacitor workflow has been added to your project repository at{' '}
              <span className="font-mono-tabular text-slate-900 dark:text-slate-200">
                .github/workflows/build-debug-apk.yml
              </span>
              .
            </p>
            <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-slate-700 dark:text-slate-300">
              <li>Use the GitHub button in chat to push lops Ai to your repository.</li>
              <li>Open the <strong>Actions</strong> tab in your GitHub repository.</li>
              <li>Run <strong>Build Android Debug APK</strong> (or push to main).</li>
              <li>Download <strong>lops-ai-debug-apk</strong> from the workflow artifacts.</li>
            </ol>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setShowApkInfo(false)}
                className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
