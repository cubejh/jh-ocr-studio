import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  Check,
  Edit3,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  ApiKeySource,
  CloudApiKeyVaultRecord,
  CustomPromptItem,
  FREE_MODEL_OPTIONS,
  LogLevel,
  PromptCategory,
  UserSettingsData,
} from '../types';
import { BASE_OCR_PROMPT } from '../utils/prompts';
import { ApiKeyManagerCard } from './ApiKeyManagerCard';

interface SettingsPromptsTabProps {
  user: User | null;
  apiKey: string;
  apiKeySource: ApiKeySource;
  rememberLocally: boolean;
  cloudVault: CloudApiKeyVaultRecord | null;
  vaultPermissionError: string | null;
  onApplyLocalKey: (nextKey: string, persistInLocalStorage: boolean) => void;
  onClearLocalKey: () => void;
  onSaveKeyToCloud: (rawKey: string, passphrase: string) => Promise<void>;
  onUnlockCloudKey: (passphrase: string) => Promise<void>;
  onDeleteCloudKey: () => Promise<void>;
  onSignIn: () => Promise<void>;
  onLog: (level: LogLevel, message: string) => void;
  settings: UserSettingsData;
  onSettingsChange: (next: UserSettingsData) => void;
  onSaveSettings: () => Promise<void>;
  onResetSettings: () => void;
  isSavingSettings: boolean;
  basePromptText: string;
  onBasePromptChange: (next: string) => void;
  onResetBasePrompt: () => void;
  prompts: CustomPromptItem[];
  onCreatePrompt: (payload: {
    title: string;
    content: string;
    category: PromptCategory;
  }) => Promise<void>;
  onUpdatePrompt: (
    id: string,
    payload: { title: string; content: string; category: PromptCategory }
  ) => Promise<void>;
  onDeletePrompt: (id: string) => Promise<void>;
  onApplyPromptToOcr: (prompt: CustomPromptItem) => void;
}

const CATEGORY_LABELS: Record<PromptCategory, string> = {
  append: '尾端串接補充',
  full: '完整基底 Prompt',
  quick: '快速分析專用',
};

export const SettingsPromptsTab: React.FC<SettingsPromptsTabProps> = ({
  user,
  apiKey,
  apiKeySource,
  rememberLocally,
  cloudVault,
  vaultPermissionError,
  onApplyLocalKey,
  onClearLocalKey,
  onSaveKeyToCloud,
  onUnlockCloudKey,
  onDeleteCloudKey,
  onSignIn,
  onLog,
  settings,
  onSettingsChange,
  onSaveSettings,
  onResetSettings,
  isSavingSettings,
  basePromptText,
  onBasePromptChange,
  onResetBasePrompt,
  prompts,
  onCreatePrompt,
  onUpdatePrompt,
  onDeletePrompt,
  onApplyPromptToOcr,
}) => {
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<PromptCategory>('append');
  const [newContent, setNewContent] = useState('');
  const [creatingPrompt, setCreatingPrompt] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<PromptCategory>('append');
  const [editContent, setEditContent] = useState('');
  const [updatingPrompt, setUpdatingPrompt] = useState(false);

  const [savedToast, setSavedToast] = useState(false);

  const handleSaveSettingsClick = async () => {
    await onSaveSettings();
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim()) return;
    setCreatingPrompt(true);
    try {
      await onCreatePrompt({
        title: newTitle.trim(),
        content: newContent.trim(),
        category: newCategory,
      });
      setNewTitle('');
      setNewContent('');
      setNewCategory('append');
    } finally {
      setCreatingPrompt(false);
    }
  };

  const startEdit = (item: CustomPromptItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditCategory(item.category);
    setEditContent(item.content);
  };

  const handleUpdate = async (id: string) => {
    if (!editTitle.trim() || !editContent.trim()) return;
    setUpdatingPrompt(true);
    try {
      await onUpdatePrompt(id, {
        title: editTitle.trim(),
        content: editContent.trim(),
        category: editCategory,
      });
      setEditingId(null);
    } finally {
      setUpdatingPrompt(false);
    }
  };

  const isBaseModified = basePromptText.trim() !== BASE_OCR_PROMPT.trim();

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Personal Gemini API Key (BYOK) + Workspace Environment Settings */}
      <div className="xl:col-span-5 space-y-5">
        <ApiKeyManagerCard
          user={user}
          apiKey={apiKey}
          apiKeySource={apiKeySource}
          rememberLocally={rememberLocally}
          cloudVault={cloudVault}
          vaultPermissionError={vaultPermissionError}
          onApplyLocalKey={onApplyLocalKey}
          onClearLocalKey={onClearLocalKey}
          onSaveKeyToCloud={onSaveKeyToCloud}
          onUnlockCloudKey={onUnlockCloudKey}
          onDeleteCloudKey={onDeleteCloudKey}
          onSignIn={onSignIn}
          onLog={onLog}
        />

        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                工作區預設環境設定
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {user
                  ? `已連結雲端同步（${user.email}）`
                  : '免登入模式：設定自動儲存於本機瀏覽器'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onResetSettings}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#161F30] border border-[#243248] text-slate-300 hover:text-white hover:border-slate-500 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                還原預設
              </button>
              <button
                type="button"
                disabled={isSavingSettings}
                onClick={handleSaveSettingsClick}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                {isSavingSettings ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    儲存中...
                  </>
                ) : savedToast ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    {user ? '已同步雲端' : '已儲存本機'}
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    儲存設定
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="space-y-3.5 text-xs">
            <label className="block space-y-1.5">
              <span className="text-slate-300 font-medium">預設辨識模型</span>
              <select
                value={settings.defaultModel}
                onChange={(e) =>
                  onSettingsChange({ ...settings, defaultModel: e.target.value })
                }
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 font-mono focus:outline-none focus:border-sky-400"
              >
                {FREE_MODEL_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.useCustomModel}
                  onChange={(e) =>
                    onSettingsChange({
                      ...settings,
                      useCustomModel: e.target.checked,
                    })
                  }
                  className="accent-sky-400"
                />
                <span>預設改用自行輸入的模型名稱</span>
              </label>
              <input
                type="text"
                maxLength={120}
                value={settings.customModelName}
                onChange={(e) =>
                  onSettingsChange({
                    ...settings,
                    customModelName: e.target.value,
                  })
                }
                placeholder="自訂模型名稱（例如 gemini-3.5-flash-lite）"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 font-mono focus:outline-none focus:border-sky-400"
              />
            </div>

            <div className="grid grid-cols-3 gap-3 pt-1">
              <label className="space-y-1">
                <span className="text-slate-400 block">字體大小 (pt)</span>
                <input
                  type="number"
                  min={6}
                  max={36}
                  value={settings.defaultFontSizePt}
                  onChange={(e) =>
                    onSettingsChange({
                      ...settings,
                      defaultFontSizePt: Math.max(
                        6,
                        Math.min(36, Number(e.target.value) || 12)
                      ),
                    })
                  }
                  className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-[#243248] rounded text-slate-100 font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block">預設字體顏色</span>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={settings.defaultFontColor}
                    onChange={(e) =>
                      onSettingsChange({
                        ...settings,
                        defaultFontColor: e.target.value.toUpperCase(),
                      })
                    }
                    className="h-8 w-8 rounded bg-transparent border border-[#243248] cursor-pointer"
                  />
                  <span className="font-mono text-slate-300">
                    {settings.defaultFontColor}
                  </span>
                </div>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block">輸出檔名前綴（留空不加）</span>
                <input
                  type="text"
                  maxLength={50}
                  placeholder="選填，如 OCR_"
                  value={settings.defaultFilenamePrefix}
                  onChange={(e) =>
                    onSettingsChange({
                      ...settings,
                      defaultFilenamePrefix: e.target.value,
                    })
                  }
                  className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-[#243248] rounded text-slate-100 placeholder:text-slate-500 font-mono"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              {(
                [
                  { key: 'defaultExtractFigures', label: '預設輸出輔助圖片' },
                  { key: 'defaultItalicMath', label: '預設套用數學斜體' },
                  { key: 'defaultMarkedOnly', label: '預設僅選劃記題目' },
                  { key: 'defaultGenerateSolutions', label: '預設提供詳解' },
                  { key: 'defaultMergeQA', label: '預設整合題目答案' },
                  { key: 'defaultIgnoreHandwriting', label: '預設忽略手寫筆跡' },
                ] as const
              ).map(({ key, label }) => (
                <label
                  key={key}
                  className="flex items-center gap-2 p-2 rounded bg-[#0D131F] border border-[#1F2A3C] text-slate-200 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={settings[key]}
                    onChange={(e) =>
                      onSettingsChange({ ...settings, [key]: e.target.checked })
                    }
                    className="accent-sky-400"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <label className="block space-y-1.5">
              <span className="text-slate-300 font-medium">預設補充 Prompt</span>
              <textarea
                rows={3}
                maxLength={2000}
                value={settings.defaultAppendPrompt}
                onChange={(e) =>
                  onSettingsChange({
                    ...settings,
                    defaultAppendPrompt: e.target.value,
                  })
                }
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>
          </div>
        </section>
      </div>

      {/* Right: Editable Default Base Prompt + Saved Custom Prompt Library */}
      <div className="xl:col-span-7 space-y-5">
        {/* Editable Default Base OCR Prompt with Restore Default */}
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                預設主 OCR Prompt（可直接調整或還原預設）
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isBaseModified
                  ? '目前已使用自訂修改版主 Prompt · 可隨時一鍵還原預設規則'
                  : '目前為系統預設精準數學 OCR Prompt（含上下標一致性與最小化 $...$ 規範）'}
              </p>
            </div>
            <button
              type="button"
              onClick={onResetBasePrompt}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#161F30] border border-[#243248] text-slate-300 hover:text-white hover:border-slate-500 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              還原預設 Prompt
            </button>
          </div>

          <textarea
            rows={8}
            value={basePromptText}
            onChange={(e) => onBasePromptChange(e.target.value)}
            className="w-full p-3.5 text-xs font-mono bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-200 leading-relaxed focus:outline-none focus:border-sky-400 resize-y"
          />
        </section>

        {/* Saved Custom Prompt Library (Works seamlessly both logged-in and guest!) */}
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              自訂 Prompt 庫
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              建立常用的補充指令或完整基底 Prompt，於「OCR 轉 Word」與「快速分析」中一鍵套用
            </p>
          </div>

          <form
            onSubmit={handleCreate}
            className="p-4 rounded-lg bg-[#0D131F] border border-[#1F2A3C] space-y-3"
          >
            <div className="text-xs font-semibold text-slate-200">
              新增自訂 Prompt
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                maxLength={100}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Prompt 名稱（例：學測多選題格式）"
                className="sm:col-span-2 px-3 py-2 text-xs bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
              <select
                value={newCategory}
                onChange={(e) =>
                  setNewCategory(e.target.value as PromptCategory)
                }
                className="px-3 py-2 text-xs bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 focus:outline-none focus:border-sky-400"
              >
                <option value="append">尾端串接補充</option>
                <option value="full">完整基底 Prompt</option>
                <option value="quick">快速分析專用</option>
              </select>
            </div>

            <textarea
              rows={3}
              required
              maxLength={4000}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="輸入 Prompt 內容..."
              className="w-full px-3 py-2 text-xs font-mono bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400 resize-y"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={creatingPrompt || !newTitle.trim() || !newContent.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 whitespace-nowrap"
              >
                {creatingPrompt ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    儲存中...
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    {user ? '新增至雲端 Prompt 庫' : '新增至本機 Prompt 庫'}
                  </>
                )}
              </button>
            </div>
          </form>

          {prompts.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-[#1F2A3C] rounded-lg">
              目前尚未建立自訂 Prompt，請由上方表單新增。
            </div>
          ) : (
            <div className="divide-y divide-[#1F2A3C] border border-[#1F2A3C] rounded-lg bg-[#0D131F]">
              {prompts.map((item) => {
                const isEditing = editingId === item.id;
                return (
                  <div key={item.id} className="p-4 space-y-2.5">
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            maxLength={100}
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="sm:col-span-2 px-3 py-1.5 text-xs bg-[#0B0F17] border border-[#243248] rounded text-slate-100"
                          />
                          <select
                            value={editCategory}
                            onChange={(e) =>
                              setEditCategory(e.target.value as PromptCategory)
                            }
                            className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-[#243248] rounded text-slate-100"
                          >
                            <option value="append">尾端串接補充</option>
                            <option value="full">完整基底 Prompt</option>
                            <option value="quick">快速分析專用</option>
                          </select>
                        </div>
                        <textarea
                          rows={4}
                          maxLength={4000}
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          className="w-full px-3 py-2 text-xs font-mono bg-[#0B0F17] border border-[#243248] rounded text-slate-100"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={updatingPrompt}
                            onClick={() => void handleUpdate(item.id)}
                            className="px-3.5 py-1.5 text-xs font-semibold rounded bg-sky-500 text-slate-950 hover:bg-sky-400"
                          >
                            {updatingPrompt ? '更新中...' : '儲存修改'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-100">
                              {item.title}
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                              {CATEGORY_LABELS[item.category]}
                              {item.updatedAtLabel && (
                                <>
                                  <span className="mx-1.5" aria-hidden="true">·</span>
                                  <span>更新於 {item.updatedAtLabel}</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => onApplyPromptToOcr(item)}
                              className="px-2.5 py-1 text-xs font-medium rounded bg-sky-500/15 border border-sky-500/40 text-sky-300 hover:bg-sky-500/25 transition-colors whitespace-nowrap"
                            >
                              帶入 OCR
                            </button>
                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              aria-label="編輯"
                              className="p-1.5 text-slate-400 hover:text-slate-100"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeletePrompt(item.id)}
                              aria-label="刪除"
                              className="p-1.5 text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <pre className="text-xs font-mono text-slate-300 bg-[#0B0F17] border border-[#1A2434] rounded p-3 whitespace-pre-wrap max-h-32 overflow-y-auto leading-relaxed">
                          {item.content}
                        </pre>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
