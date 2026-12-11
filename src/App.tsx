import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  Check,
  Cloud,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Unlock,
  X,
} from 'lucide-react';
import { auth, signInWithGoogle, signOutUser } from './firebase';
import {
  ApiKeySource,
  CloudApiKeyVaultRecord,
  CustomPromptItem,
  DEFAULT_USER_SETTINGS,
  DocxStyleOptions,
  LogLevel,
  OcrPromptFlags,
  PromptCategory,
  QuotaAlertState,
  TerminalLogEntry,
  UserSettingsData,
  WorkspaceTab,
} from './types';
import {
  createCustomPrompt,
  deleteCustomPrompt,
  deleteEncryptedApiKeyVault,
  loadCustomPrompts,
  loadEncryptedApiKeyVault,
  loadUserSettings,
  saveEncryptedApiKeyVault,
  saveUserSettings,
  updateCustomPrompt,
  VaultPermissionError,
} from './services/firestoreService';
import {
  buildApiKeyHint,
  decryptApiKeyFromCloud,
  encryptApiKeyForCloud,
  sanitizeSecretText,
  validateApiKeyFormat,
} from './utils/keyCrypto';
import { BASE_OCR_PROMPT } from './utils/prompts';
import { QuotaAlertBanner } from './components/QuotaAlertBanner';
import { OcrToDocxTab } from './components/OcrToDocxTab';
import { QuickAnalyzeTab } from './components/QuickAnalyzeTab';
import { PdfToolsTab } from './components/PdfToolsTab';
import { DocxFormatterTab } from './components/DocxFormatterTab';
import { SettingsPromptsTab } from './components/SettingsPromptsTab';
import { TerminalFooter } from './components/TerminalFooter';

const NAV_TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'ocr', label: 'OCR 轉 Word' },
  { id: 'quick', label: '快速分析' },
  { id: 'pdf', label: 'PDF 剪裁合併' },
  { id: 'docx', label: 'Word 小工具' },
  { id: 'settings', label: '設定與 Prompt' },
];

const LOCAL_SETTINGS_KEY = 'jh_ocr_tool_settings_v1';
const LOCAL_PROMPTS_KEY = 'jh_ocr_tool_prompts_v1';
const LOCAL_BASE_PROMPT_KEY = 'jh_ocr_tool_base_prompt_v1';
const SESSION_API_KEY_STORAGE = 'jh_ocr_tool_user_api_key_session_v1';
const LOCAL_API_KEY_STORAGE = 'jh_ocr_tool_user_api_key_local_v1';

function nowTimeLabel(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

function readInitialApiKey(): {
  apiKey: string;
  source: ApiKeySource;
  rememberLocally: boolean;
} {
  try {
    const sessionKey = (sessionStorage.getItem(SESSION_API_KEY_STORAGE) || '').trim();
    if (sessionKey) {
      const hasLocal = Boolean((localStorage.getItem(LOCAL_API_KEY_STORAGE) || '').trim());
      return { apiKey: sessionKey, source: 'session', rememberLocally: hasLocal };
    }
    const localKey = (localStorage.getItem(LOCAL_API_KEY_STORAGE) || '').trim();
    if (localKey) {
      return { apiKey: localKey, source: 'local', rememberLocally: true };
    }
  } catch {
    // Ignore browser storage restrictions
  }
  return { apiKey: '', source: 'none', rememberLocally: false };
}

function readLocalSettings(): UserSettingsData {
  try {
    const raw = localStorage.getItem(LOCAL_SETTINGS_KEY);
    if (!raw) return DEFAULT_USER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<UserSettingsData>;
    const merged: UserSettingsData = { ...DEFAULT_USER_SETTINGS, ...parsed };
    if (merged.defaultModel === 'gemini-2.5-flash') {
      merged.defaultModel = DEFAULT_USER_SETTINGS.defaultModel;
    }
    return merged;
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

function readLocalPrompts(): CustomPromptItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_PROMPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomPromptItem[]) : [];
  } catch {
    return [];
  }
}

function readLocalBasePrompt(): string {
  try {
    const raw = localStorage.getItem(LOCAL_BASE_PROMPT_KEY);
    return raw && raw.trim().length > 0 ? raw : BASE_OCR_PROMPT;
  } catch {
    return BASE_OCR_PROMPT;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('ocr');

  // User-supplied BYOK Gemini API Key State (never reads developer/server env keys)
  const initialKeyState = readInitialApiKey();
  const [apiKey, setApiKey] = useState<string>(initialKeyState.apiKey);
  const [apiKeySource, setApiKeySource] = useState<ApiKeySource>(initialKeyState.source);
  const [rememberLocally, setRememberLocally] = useState<boolean>(
    initialKeyState.rememberLocally
  );
  const [cloudVault, setCloudVault] = useState<CloudApiKeyVaultRecord | null>(null);
  const [vaultPermissionError, setVaultPermissionError] = useState<string | null>(null);
  const [quickUnlockPassphrase, setQuickUnlockPassphrase] = useState('');
  const [quickUnlocking, setQuickUnlocking] = useState(false);
  const [quickUnlockError, setQuickUnlockError] = useState<string | null>(null);
  const [quickApiKeyDraft, setQuickApiKeyDraft] = useState('');
  const [quickApiKeyError, setQuickApiKeyError] = useState<string | null>(null);
  const apiKeyRef = useRef(apiKey);
  apiKeyRef.current = apiKey;

  // Auth & Cloud State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [dismissLoginNotice, setDismissLoginNotice] = useState(false);
  const [savedPrompts, setSavedPrompts] = useState<CustomPromptItem[]>(() =>
    readLocalPrompts()
  );
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Active Workspace Settings (initialized from local defaults so guest mode works seamlessly)
  const initialSettings = readLocalSettings();
  const [settings, setSettings] = useState<UserSettingsData>(initialSettings);
  const [selectedModel, setSelectedModel] = useState<string>(initialSettings.defaultModel);
  const [useCustomModel, setUseCustomModel] = useState<boolean>(initialSettings.useCustomModel);
  const [customModelName, setCustomModelName] = useState<string>(initialSettings.customModelName);
  const [basePromptText, setBasePromptText] = useState<string>(() => readLocalBasePrompt());

  const [flags, setFlags] = useState<OcrPromptFlags>({
    markedOnly: initialSettings.defaultMarkedOnly,
    generateSolutions: initialSettings.defaultGenerateSolutions,
    mergeQA: initialSettings.defaultMergeQA,
    ignoreHandwriting: initialSettings.defaultIgnoreHandwriting,
    extractFigures: initialSettings.defaultExtractFigures,
  });
  const [styleOptions, setStyleOptions] = useState<DocxStyleOptions>({
    fontColor: initialSettings.defaultFontColor,
    fontSizePt: initialSettings.defaultFontSizePt,
    italicMath: initialSettings.defaultItalicMath,
    convertScripts: true,
    filenamePrefix: initialSettings.defaultFilenamePrefix,
  });
  const [appendPrompt, setAppendPrompt] = useState<string>(initialSettings.defaultAppendPrompt);

  // Quota Alert & Terminal Logs
  const [quotaAlert, setQuotaAlert] = useState<QuotaAlertState>({
    visible: false,
    failedModel: '',
    message: '',
  });
  const [logs, setLogs] = useState<TerminalLogEntry[]>([
    {
      id: 'init',
      timestamp: nowTimeLabel(),
      level: 'info',
      message: initialKeyState.apiKey
        ? `JH OCR tool 已就緒（BYOK 模式 · 已載入個人金鑰 ${buildApiKeyHint(initialKeyState.apiKey)}）。`
        : 'JH OCR tool 已就緒（BYOK 自備金鑰模式）：請先輸入您的個人 Gemini API 金鑰，或登入 Google 解鎖先前儲存的金鑰。',
    },
  ]);

  const addLog = useCallback((level: LogLevel, message: string) => {
    const safeMessage = sanitizeSecretText(message, apiKeyRef.current);
    setLogs((prev) => [
      ...prev.slice(-149),
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowTimeLabel(),
        level,
        message: safeMessage,
      },
    ]);
  }, []);

  const applySettingsToWorkspace = useCallback((loaded: UserSettingsData) => {
    setSettings(loaded);
    setSelectedModel(loaded.defaultModel);
    setUseCustomModel(loaded.useCustomModel);
    setCustomModelName(loaded.customModelName);
    setFlags({
      markedOnly: loaded.defaultMarkedOnly,
      generateSolutions: loaded.defaultGenerateSolutions,
      mergeQA: loaded.defaultMergeQA,
      ignoreHandwriting: loaded.defaultIgnoreHandwriting,
      extractFigures: loaded.defaultExtractFigures,
    });
    setStyleOptions((prev) => ({
      ...prev,
      fontColor: loaded.defaultFontColor,
      fontSizePt: loaded.defaultFontSizePt,
      italicMath: loaded.defaultItalicMath,
      filenamePrefix: loaded.defaultFilenamePrefix,
    }));
    setAppendPrompt(loaded.defaultAppendPrompt);
  }, []);

  const handleApplyLocalKey = useCallback(
    (nextKey: string, persistInLocalStorage: boolean) => {
      const cleaned = nextKey.trim();
      setApiKey(cleaned);
      setRememberLocally(persistInLocalStorage);
      try {
        if (persistInLocalStorage) {
          localStorage.setItem(LOCAL_API_KEY_STORAGE, cleaned);
          sessionStorage.removeItem(SESSION_API_KEY_STORAGE);
          setApiKeySource('local');
        } else {
          sessionStorage.setItem(SESSION_API_KEY_STORAGE, cleaned);
          localStorage.removeItem(LOCAL_API_KEY_STORAGE);
          setApiKeySource('session');
        }
      } catch {
        setApiKeySource('session');
      }
      addLog(
        'success',
        `已套用您的個人 Gemini API 金鑰（${buildApiKeyHint(cleaned)}，${
          persistInLocalStorage ? '記住於本機瀏覽器' : '僅本次分頁有效'
        }）。`
      );
    },
    [addLog]
  );

  const handleClearLocalKey = useCallback(() => {
    setApiKey('');
    setApiKeySource('none');
    setRememberLocally(false);
    try {
      sessionStorage.removeItem(SESSION_API_KEY_STORAGE);
      localStorage.removeItem(LOCAL_API_KEY_STORAGE);
    } catch {
      // Ignore storage errors
    }
    addLog('info', '已清除本機與記憶體中的個人 Gemini API 金鑰。');
  }, [addLog]);

  const handleSaveKeyToCloud = useCallback(
    async (rawKey: string, passphrase: string) => {
      if (!user) {
        throw new Error('請先登入 Google 帳號。');
      }
      const encrypted = await encryptApiKeyForCloud(rawKey, passphrase, user.uid);
      const saved = await saveEncryptedApiKeyVault(user.uid, encrypted);
      setCloudVault(saved);
      setVaultPermissionError(null);
      addLog(
        'success',
        `已使用 AES-256-GCM 端對端加密並儲存您的 API 金鑰至雲端（${saved.keyHint}）。`
      );
    },
    [addLog, user]
  );

  const handleUnlockCloudKey = useCallback(
    async (passphrase: string) => {
      if (!user || !cloudVault) {
        throw new Error('目前沒有可解鎖的雲端加密金鑰。');
      }
      const decrypted = await decryptApiKeyFromCloud(cloudVault, passphrase, user.uid);
      // Keep cloud-decrypted key in memory + sessionStorage only (never persist to localStorage)
      setApiKey(decrypted);
      setApiKeySource('cloud');
      setRememberLocally(false);
      try {
        sessionStorage.setItem(SESSION_API_KEY_STORAGE, decrypted);
      } catch {
        // Ignore storage errors
      }
      addLog(
        'success',
        `已於瀏覽器本地解密並載入您的雲端 API 金鑰（${buildApiKeyHint(decrypted)}）。`
      );
    },
    [addLog, cloudVault, user]
  );

  const handleDeleteCloudKey = useCallback(async () => {
    if (!user) {
      throw new Error('請先登入 Google 帳號。');
    }
    await deleteEncryptedApiKeyVault(user.uid);
    setCloudVault(null);
    addLog('info', '已刪除雲端儲存的加密 API 金鑰。');
  }, [addLog, user]);

  // Subscribe to Firebase Auth & automatically load saved Firestore data on login
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);

      if (currentUser) {
        addLog('info', `已登入 Google：${currentUser.displayName || currentUser.email}`);
        setVaultPermissionError(null);

        try {
          const [loadedSettings, loadedPrompts] = await Promise.all([
            loadUserSettings(currentUser.uid),
            loadCustomPrompts(currentUser.uid),
          ]);
          if (loadedSettings) {
            applySettingsToWorkspace(loadedSettings);
            localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(loadedSettings));
            addLog('success', '已自動載入您先前儲存的雲端環境設定。');
          }
          setSavedPrompts(loadedPrompts);
          if (loadedPrompts.length > 0) {
            addLog('info', `已自動載入 ${loadedPrompts.length} 筆雲端自訂 Prompt。`);
          }
        } catch (err) {
          addLog(
            'error',
            `載入雲端設定或 Prompt 失敗：${err instanceof Error ? err.message : String(err)}`
          );
        }

        // Independently check userSecrets encrypted API key vault so permission errors don't break settings
        try {
          const vault = await loadEncryptedApiKeyVault(currentUser.uid);
          setCloudVault(vault);
          if (vault) {
            addLog(
              'info',
              `偵測到您先前儲存的雲端加密 API 金鑰（${vault.keyHint}），請輸入保護密碼解鎖載入。`
            );
          }
        } catch (err) {
          if (err instanceof VaultPermissionError) {
            setVaultPermissionError(err.message);
            addLog('warn', err.message);
          } else {
            addLog(
              'warn',
              `讀取雲端加密金鑰狀態失敗：${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      } else {
        setCloudVault(null);
        setVaultPermissionError(null);
        setQuickUnlockPassphrase('');
        setQuickUnlockError(null);
        setSavedPrompts(readLocalPrompts());
      }
    });

    return () => unsubscribe();
  }, [addLog, applySettingsToWorkspace]);

  const handleSignIn = async () => {
    try {
      addLog('progress', '正在開啟 Google 登入視窗以載入雲端資料...');
      await signInWithGoogle();
    } catch (err) {
      addLog(
        'error',
        `Google 登入未完成：${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleSignOut = async () => {
    // Security hygiene: immediately clear any active session/cloud key so the next user on this browser cannot use it
    setApiKey('');
    setApiKeySource('none');
    setCloudVault(null);
    setQuickUnlockPassphrase('');
    setQuickUnlockError(null);
    try {
      sessionStorage.removeItem(SESSION_API_KEY_STORAGE);
    } catch {
      // Ignore storage errors
    }
    await signOutUser();
    addLog('info', '已登出 Google 帳號，並清除工作階段中的 API 金鑰。');
  };

  const handleQuickUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickUnlockError(null);
    setQuickUnlocking(true);
    try {
      await handleUnlockCloudKey(quickUnlockPassphrase);
      setQuickUnlockPassphrase('');
    } catch (err) {
      setQuickUnlockError(err instanceof Error ? err.message : '解鎖失敗，請確認保護密碼。');
    } finally {
      setQuickUnlocking(false);
    }
  };

  const handleQuickApiKeySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateApiKeyFormat(quickApiKeyDraft);
    if (!check.valid) {
      setQuickApiKeyError(check.error || '請輸入有效的 Gemini API 金鑰。');
      return;
    }
    setQuickApiKeyError(null);
    handleApplyLocalKey(check.cleaned, false);
    setQuickApiKeyDraft('');
  };

  const handleSaveSettings = async () => {
    setIsSavingSettings(true);
    localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(settings));
    applySettingsToWorkspace(settings);

    if (!user) {
      setIsSavingSettings(false);
      addLog('success', '工作區設定已儲存至本機瀏覽器。');
      return;
    }

    addLog('progress', '正在將工作區環境設定同步至雲端...');
    try {
      await saveUserSettings(user.uid, settings);
      addLog('success', '工作區環境設定已同步至您的 Google 帳號雲端。');
    } catch (err) {
      addLog(
        'error',
        `儲存雲端設定失敗：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleResetSettings = () => {
    applySettingsToWorkspace(DEFAULT_USER_SETTINGS);
    localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(DEFAULT_USER_SETTINGS));
    addLog('info', '已還原所有工作區設定為預設值（點擊「儲存設定」可同步覆寫雲端）。');
  };

  const handleBasePromptChange = (next: string) => {
    setBasePromptText(next);
    localStorage.setItem(LOCAL_BASE_PROMPT_KEY, next);
  };

  const handleResetBasePrompt = () => {
    setBasePromptText(BASE_OCR_PROMPT);
    localStorage.removeItem(LOCAL_BASE_PROMPT_KEY);
    addLog('info', '已還原預設主 OCR Prompt。');
  };

  const handleCreatePrompt = async (payload: {
    title: string;
    content: string;
    category: PromptCategory;
  }) => {
    if (!user) {
      const localItem: CustomPromptItem = {
        id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: 'local',
        title: payload.title,
        content: payload.content,
        category: payload.category,
        updatedAtLabel: new Date().toLocaleDateString('zh-TW'),
      };
      setSavedPrompts((prev) => {
        const next = [localItem, ...prev];
        localStorage.setItem(LOCAL_PROMPTS_KEY, JSON.stringify(next));
        return next;
      });
      addLog('success', `已儲存自訂 Prompt 至本機：「${localItem.title}」`);
      return;
    }

    addLog('progress', `正在儲存自訂 Prompt：「${payload.title}」...`);
    try {
      const created = await createCustomPrompt(user.uid, payload);
      setSavedPrompts((prev) => [created, ...prev]);
      addLog('success', `已儲存雲端 Prompt：「${created.title}」`);
    } catch (err) {
      addLog(
        'error',
        `儲存 Prompt 失敗：${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleUpdatePrompt = async (
    id: string,
    payload: { title: string; content: string; category: PromptCategory }
  ) => {
    if (!user || id.startsWith('local_')) {
      setSavedPrompts((prev) => {
        const next = prev.map((p) =>
          p.id === id
            ? {
                ...p,
                title: payload.title,
                content: payload.content,
                category: payload.category,
                updatedAtLabel: new Date().toLocaleDateString('zh-TW'),
              }
            : p
        );
        localStorage.setItem(LOCAL_PROMPTS_KEY, JSON.stringify(next));
        return next;
      });
      addLog('success', `已更新本機 Prompt：「${payload.title}」`);
      return;
    }

    addLog('progress', `正在更新 Prompt：「${payload.title}」...`);
    try {
      await updateCustomPrompt(id, payload);
      setSavedPrompts((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                title: payload.title,
                content: payload.content,
                category: payload.category,
                updatedAtLabel: new Date().toLocaleDateString('zh-TW'),
              }
            : p
        )
      );
      addLog('success', `已更新雲端 Prompt：「${payload.title}」`);
    } catch (err) {
      addLog(
        'error',
        `更新 Prompt 失敗：${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleDeletePrompt = async (id: string) => {
    if (!user || id.startsWith('local_')) {
      setSavedPrompts((prev) => {
        const next = prev.filter((p) => p.id !== id);
        localStorage.setItem(LOCAL_PROMPTS_KEY, JSON.stringify(next));
        return next;
      });
      addLog('info', '已刪除本機自訂 Prompt。');
      return;
    }

    try {
      await deleteCustomPrompt(id);
      setSavedPrompts((prev) => prev.filter((p) => p.id !== id));
      addLog('info', '已刪除雲端自訂 Prompt。');
    } catch (err) {
      addLog(
        'error',
        `刪除 Prompt 失敗：${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleQuotaExceeded = useCallback((modelName: string, message: string) => {
    setQuotaAlert({
      visible: true,
      failedModel: modelName,
      message,
    });
  }, []);

  const showQuickUnlockBanner = Boolean(user && cloudVault && !apiKey);
  const showMissingKeyBanner =
    !apiKey && !showQuickUnlockBanner && (activeTab === 'ocr' || activeTab === 'quick');

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-b border-[#1F2A3C]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('ocr')}
            className="text-lg font-bold tracking-tight text-slate-50 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0"
          >
            JH OCR tool
          </button>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          <nav
            aria-label="主要功能分頁"
            className="hidden md:flex items-center gap-6 overflow-x-auto"
          >
            {NAV_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-sky-400 text-slate-50'
                      : 'border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Account Action */}
          <div className="flex items-center shrink-0">
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#111827] border border-[#243248] text-slate-200 hover:border-slate-500 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5 text-slate-400" />
                <span className="max-w-[110px] truncate">
                  {user.displayName || '已登入'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Google 登入
              </button>
            )}
          </div>
        </div>

        {/* Mobile horizontal tab bar */}
        <div className="md:hidden border-t border-[#161F30] px-4 overflow-x-auto flex items-center gap-4">
          {NAV_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-sky-400 text-slate-50'
                    : 'border-transparent text-slate-400'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 pt-5 pb-20 space-y-5">
        {/* Quick Unlock Banner when user is signed in and has a cloud-encrypted API key */}
        {showQuickUnlockBanner && cloudVault && (
          <form
            onSubmit={handleQuickUnlockSubmit}
            className="bg-[#111827] border border-sky-500/40 rounded-xl px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-start sm:items-center gap-2.5 text-slate-200">
              <Lock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5 sm:mt-0" />
              <div className="space-y-0.5">
                <div className="font-medium">
                  已偵測到您雲端加密儲存的 Gemini API 金鑰（{cloudVault.keyHint}）
                </div>
                {quickUnlockError ? (
                  <p className="text-rose-300">{quickUnlockError}</p>
                ) : (
                  <p className="text-slate-400">
                    請輸入您的保護密碼於本機解密載入，即可立即開始 OCR 辨識。
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="password"
                value={quickUnlockPassphrase}
                onChange={(e) => setQuickUnlockPassphrase(e.target.value)}
                placeholder="輸入保護密碼"
                autoComplete="current-password"
                maxLength={128}
                className="w-48 sm:w-56 px-3 py-1.5 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                disabled={quickUnlocking || !quickUnlockPassphrase}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                {quickUnlocking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Unlock className="w-3.5 h-3.5" />
                )}
                解鎖載入
              </button>
            </div>
          </form>
        )}

        {/* Missing Personal API Key Notice + Quick Paste Input on AI OCR tabs */}
        {showMissingKeyBanner && (
          <form
            onSubmit={handleQuickApiKeySubmit}
            className="bg-amber-950/35 border border-amber-500/40 rounded-xl px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-start sm:items-center gap-2.5 text-amber-100">
              <KeyRound className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <div className="space-y-0.5">
                <div>
                  尚未設定您的 Gemini API 金鑰（BYOK 自備金鑰，由瀏覽器直連 Google API，不使用開發者額度）。
                </div>
                {quickApiKeyError && (
                  <p className="text-rose-300">{quickApiKeyError}</p>
                )}
              </div>
            </div>
            <div className="flex items-center flex-wrap gap-2 shrink-0">
              <input
                type="password"
                value={quickApiKeyDraft}
                onChange={(e) => {
                  setQuickApiKeyDraft(e.target.value);
                  if (quickApiKeyError) setQuickApiKeyError(null);
                }}
                placeholder="快速貼上 Gemini API Key（AIza...）"
                autoComplete="off"
                spellCheck={false}
                maxLength={256}
                className="w-56 sm:w-64 px-3 py-1.5 bg-[#0B0F17] border border-amber-500/40 rounded-lg text-slate-100 font-mono placeholder:text-slate-500 focus:outline-none focus:border-amber-300"
              />
              <button
                type="submit"
                disabled={!quickApiKeyDraft.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold rounded-lg bg-amber-400 text-slate-950 hover:bg-amber-300 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                套用
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="inline-flex items-center gap-1 px-3 py-1.5 font-medium rounded-lg bg-[#161F30] border border-amber-500/40 text-amber-100 hover:bg-[#1E2A40] transition-colors whitespace-nowrap"
              >
                進階設定
              </button>
              {!user && (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg bg-[#161F30] border border-amber-500/40 text-amber-100 hover:bg-[#1E2A40] transition-colors whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  登入載入舊金鑰
                </button>
              )}
            </div>
          </form>
        )}

        {/* Single Top Reminder Banner for Google Cloud Sync (only when signed out & key already set or on non-OCR tab) */}
        {authReady && !user && !dismissLoginNotice && !showMissingKeyBanner && (
          <div className="bg-[#111827] border border-[#1F2A3C] rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 text-slate-300">
              <Cloud className="w-4 h-4 text-sky-400 shrink-0" />
              <span>
                免登入即可自備 API 金鑰使用；登入 Google 帳號可加密同步與載入先前填寫的 API 金鑰、環境設定與自訂 Prompt。
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSignIn}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold rounded-lg bg-sky-500/15 border border-sky-400/50 text-sky-200 hover:bg-sky-500/25 transition-colors whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                登入 Google 載入資料
              </button>
              <button
                type="button"
                onClick={() => setDismissLoginNotice(true)}
                aria-label="暫時隱藏提示"
                className="p-1 text-slate-500 hover:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <QuotaAlertBanner
          alert={quotaAlert}
          onSwitchModel={(nextModel) => {
            setUseCustomModel(false);
            setSelectedModel(nextModel);
            addLog('info', `已切換辨識模型為 ${nextModel}，可立即重新執行。`);
          }}
          onEnableCustomModel={() => {
            setUseCustomModel(true);
            addLog('info', '已切換為自行輸入模型模式，請填入新的模型名稱。');
          }}
          onDismiss={() => setQuotaAlert((prev) => ({ ...prev, visible: false }))}
        />

        {activeTab === 'ocr' && (
          <OcrToDocxTab
            apiKey={apiKey}
            onOpenApiKeySettings={() => setActiveTab('settings')}
            selectedModel={selectedModel}
            useCustomModel={useCustomModel}
            customModelName={customModelName}
            onSelectPresetModel={setSelectedModel}
            onToggleCustomModel={setUseCustomModel}
            onCustomModelChange={setCustomModelName}
            flags={flags}
            onFlagsChange={setFlags}
            styleOptions={styleOptions}
            onStyleOptionsChange={setStyleOptions}
            basePromptText={basePromptText}
            appendPrompt={appendPrompt}
            onAppendPromptChange={setAppendPrompt}
            savedPrompts={savedPrompts}
            isSignedIn={Boolean(user)}
            onSavePromptSnippet={async (title, content) => {
              await handleCreatePrompt({ title, content, category: 'append' });
            }}
            onLog={addLog}
            onQuotaExceeded={handleQuotaExceeded}
          />
        )}

        {activeTab === 'quick' && (
          <QuickAnalyzeTab
            apiKey={apiKey}
            onOpenApiKeySettings={() => setActiveTab('settings')}
            selectedModel={selectedModel}
            useCustomModel={useCustomModel}
            customModelName={customModelName}
            onSelectPresetModel={setSelectedModel}
            onToggleCustomModel={setUseCustomModel}
            onCustomModelChange={setCustomModelName}
            styleOptions={styleOptions}
            basePromptText={basePromptText}
            savedPrompts={savedPrompts}
            onLog={addLog}
            onQuotaExceeded={handleQuotaExceeded}
          />
        )}

        {activeTab === 'pdf' && <PdfToolsTab onLog={addLog} />}

        {activeTab === 'docx' && <DocxFormatterTab onLog={addLog} />}

        {activeTab === 'settings' && (
          <SettingsPromptsTab
            user={user}
            apiKey={apiKey}
            apiKeySource={apiKeySource}
            rememberLocally={rememberLocally}
            cloudVault={cloudVault}
            vaultPermissionError={vaultPermissionError}
            onApplyLocalKey={handleApplyLocalKey}
            onClearLocalKey={handleClearLocalKey}
            onSaveKeyToCloud={handleSaveKeyToCloud}
            onUnlockCloudKey={handleUnlockCloudKey}
            onDeleteCloudKey={handleDeleteCloudKey}
            onSignIn={handleSignIn}
            onLog={addLog}
            settings={settings}
            onSettingsChange={setSettings}
            onSaveSettings={handleSaveSettings}
            onResetSettings={handleResetSettings}
            isSavingSettings={isSavingSettings}
            basePromptText={basePromptText}
            onBasePromptChange={handleBasePromptChange}
            onResetBasePrompt={handleResetBasePrompt}
            prompts={savedPrompts}
            onCreatePrompt={handleCreatePrompt}
            onUpdatePrompt={handleUpdatePrompt}
            onDeletePrompt={handleDeletePrompt}
            onApplyPromptToOcr={(item) => {
              if (item.category === 'full') {
                handleBasePromptChange(item.content);
                addLog('info', `已將「${item.title}」套用為主 OCR Prompt。`);
              } else {
                setAppendPrompt((prev) =>
                  prev.trim() ? `${prev.trim()}\n${item.content}` : item.content
                );
                addLog('info', `已將「${item.title}」帶入 OCR 補充欄位。`);
              }
              setActiveTab('ocr');
            }}
          />
        )}
      </main>

      {/* Terminal-style Progress Footer */}
      <TerminalFooter logs={logs} onClear={() => setLogs([])} />
    </div>
  );
}
