import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Cloud,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  ShieldCheck,
  Trash2,
  Unlock,
  Wifi,
} from 'lucide-react';
import { ApiKeySource, CloudApiKeyVaultRecord } from '../types';
import {
  buildApiKeyHint,
  isWebCryptoAvailable,
  validateApiKeyFormat,
  validateVaultPassphrase,
} from '../utils/keyCrypto';
import { fetchAvailableModels } from '../services/ocrApi';

interface ApiKeyManagerCardProps {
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
  onLog: (level: 'info' | 'progress' | 'success' | 'warn' | 'error', message: string) => void;
}

const SOURCE_LABELS: Record<ApiKeySource, string> = {
  none: '尚未設定',
  session: '僅本次分頁暫存 (sessionStorage)',
  local: '已記住於本機瀏覽器 (localStorage)',
  cloud: '已從雲端解密載入 (僅存於記憶體／分頁)',
};

export const ApiKeyManagerCard: React.FC<ApiKeyManagerCardProps> = ({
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
}) => {
  const [draftKey, setDraftKey] = useState(apiKey);
  const [showKey, setShowKey] = useState(false);
  const [persistLocal, setPersistLocal] = useState(rememberLocally);
  const [localFeedback, setLocalFeedback] = useState<{
    type: 'success' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [testingKey, setTestingKey] = useState(false);

  // Cloud vault unlock state
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Cloud vault save state
  const [savePassphrase, setSavePassphrase] = useState('');
  const [savePassphraseConfirm, setSavePassphraseConfirm] = useState('');
  const [showPassphrases, setShowPassphrases] = useState(false);
  const [savingCloud, setSavingCloud] = useState(false);
  const [cloudFeedback, setCloudFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmDeleteCloud, setConfirmDeleteCloud] = useState(false);
  const [deletingCloud, setDeletingCloud] = useState(false);

  useEffect(() => {
    setDraftKey(apiKey);
  }, [apiKey]);

  useEffect(() => {
    setPersistLocal(rememberLocally);
  }, [rememberLocally]);

  const webCryptoSupported = isWebCryptoAvailable();

  const handleApplyLocal = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateApiKeyFormat(draftKey);
    if (!check.valid) {
      setLocalFeedback({ type: 'error', text: check.error || 'API 金鑰格式無效。' });
      return;
    }
    onApplyLocalKey(check.cleaned, persistLocal);
    setLocalFeedback({
      type: check.warning ? 'warn' : 'success',
      text:
        check.warning ||
        (persistLocal
          ? `已套用金鑰（${buildApiKeyHint(check.cleaned)}）並記住於本機瀏覽器。`
          : `已套用金鑰（${buildApiKeyHint(check.cleaned)}），關閉分頁後將自動清除。`),
    });
  };

  const handleTestConnection = async () => {
    const candidate = draftKey.trim() || apiKey.trim();
    const check = validateApiKeyFormat(candidate);
    if (!check.valid) {
      setLocalFeedback({ type: 'error', text: check.error || '請先輸入有效的 API 金鑰。' });
      return;
    }
    setTestingKey(true);
    setLocalFeedback(null);
    try {
      const models = await fetchAvailableModels(check.cleaned);
      if (check.cleaned !== apiKey) {
        onApplyLocalKey(check.cleaned, persistLocal);
      }
      const msg = `連線驗證成功（${buildApiKeyHint(check.cleaned)}），偵測到 ${models.length} 個可用 Gemini 模型。`;
      setLocalFeedback({ type: 'success', text: msg });
      onLog('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '金鑰連線驗證失敗。';
      setLocalFeedback({ type: 'error', text: msg });
      onLog('error', `金鑰驗證失敗：${msg}`);
    } finally {
      setTestingKey(false);
    }
  };

  const handleClearLocal = () => {
    setDraftKey('');
    setLocalFeedback(null);
    onClearLocalKey();
  };

  const handleUnlockCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    setUnlocking(true);
    try {
      await onUnlockCloudKey(unlockPassphrase);
      setUnlockPassphrase('');
      setCloudFeedback({ type: 'success', text: '已成功解密並載入您的雲端 API 金鑰。' });
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : '解鎖雲端金鑰失敗。');
    } finally {
      setUnlocking(false);
    }
  };

  const handleSaveCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    setCloudFeedback(null);

    const targetKey = draftKey.trim() || apiKey.trim();
    const keyCheck = validateApiKeyFormat(targetKey);
    if (!keyCheck.valid) {
      setCloudFeedback({
        type: 'error',
        text: keyCheck.error || '請先在上方輸入您的 Gemini API 金鑰。',
      });
      return;
    }

    const passErr = validateVaultPassphrase(savePassphrase);
    if (passErr) {
      setCloudFeedback({ type: 'error', text: passErr });
      return;
    }

    if (savePassphrase !== savePassphraseConfirm) {
      setCloudFeedback({ type: 'error', text: '兩次輸入的保護密碼不一致，請重新確認。' });
      return;
    }

    setSavingCloud(true);
    try {
      if (keyCheck.cleaned !== apiKey) {
        onApplyLocalKey(keyCheck.cleaned, persistLocal);
      }
      await onSaveKeyToCloud(keyCheck.cleaned, savePassphrase);
      setSavePassphrase('');
      setSavePassphraseConfirm('');
      setCloudFeedback({
        type: 'success',
        text: `已使用 AES-256-GCM 端對端加密並同步至您的 Google 帳號（${buildApiKeyHint(keyCheck.cleaned)}）。`,
      });
    } catch (err) {
      setCloudFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : '加密儲存雲端金鑰失敗。',
      });
    } finally {
      setSavingCloud(false);
    }
  };

  const handleDeleteCloud = async () => {
    setDeletingCloud(true);
    setCloudFeedback(null);
    try {
      await onDeleteCloudKey();
      setConfirmDeleteCloud(false);
      setCloudFeedback({ type: 'success', text: '已永久刪除雲端儲存的加密 API 金鑰。' });
    } catch (err) {
      setCloudFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : '刪除雲端金鑰失敗。',
      });
    } finally {
      setDeletingCloud(false);
    }
  };

  return (
    <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-400" />
            <h2 className="text-base font-semibold text-slate-100">
              個人 Gemini API 金鑰（BYOK 自備金鑰）
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            所有 OCR 辨識均由您的瀏覽器直連 Google Gemini API，完全不使用開發者金鑰與額度。
          </p>
        </div>

        <a
          href="https://aistudio.google.com/apikey"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#161F30] border border-[#243248] text-sky-300 hover:border-sky-400/60 transition-colors whitespace-nowrap"
        >
          申請 Gemini API Key
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>

      {/* Active Status Box */}
      <div className="p-3 rounded-lg bg-[#0B0F17] border border-[#1F2A3C] flex items-center justify-between gap-3 flex-wrap text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck
            className={`w-4 h-4 shrink-0 ${
              apiKey ? 'text-emerald-400' : 'text-amber-400'
            }`}
          />
          <div className="min-w-0">
            <span className="text-slate-200 font-medium">
              {apiKey ? `目前金鑰：${buildApiKeyHint(apiKey)}` : '目前尚未設定 API 金鑰'}
            </span>
            <span className="text-slate-500 ml-2">· {SOURCE_LABELS[apiKeySource]}</span>
          </div>
        </div>

        {apiKey && (
          <button
            type="button"
            onClick={handleClearLocal}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded bg-rose-950/40 border border-rose-500/30 text-rose-300 hover:bg-rose-950/70 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" />
            清除本機金鑰
          </button>
        )}
      </div>

      {/* Local Key Input Form */}
      <form onSubmit={handleApplyLocal} className="space-y-3 text-xs">
        <label className="block space-y-1.5">
          <span className="text-slate-300 font-medium">輸入您的 Gemini API Key</span>
          <div className="relative">
            <input
              type={showKey ? 'text' : 'password'}
              value={draftKey}
              onChange={(e) => setDraftKey(e.target.value)}
              placeholder="AIzaSy..."
              autoComplete="off"
              spellCheck={false}
              maxLength={256}
              className="w-full pl-3 pr-10 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 font-mono placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={showKey ? '隱藏金鑰' : '顯示金鑰'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1"
            >
              {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
        </label>

        <label className="flex items-start gap-2 text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={persistLocal}
            onChange={(e) => setPersistLocal(e.target.checked)}
            className="accent-sky-400 mt-0.5"
          />
          <span className="leading-relaxed">
            記住於此瀏覽器（localStorage，僅建議個人電腦勾選；未勾選時僅存於目前分頁，關閉分頁即自動清除）
          </span>
        </label>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            套用金鑰
          </button>

          <button
            type="button"
            disabled={testingKey}
            onClick={handleTestConnection}
            className="inline-flex items-center gap-1.5 px-3 py-2 font-medium rounded-lg bg-[#161F30] border border-[#243248] text-slate-200 hover:border-sky-400/60 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {testingKey ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wifi className="w-3.5 h-3.5 text-sky-400" />
            )}
            測試金鑰連線
          </button>
        </div>

        {localFeedback && (
          <div
            className={`p-2.5 rounded-lg border text-xs leading-relaxed ${
              localFeedback.type === 'success'
                ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                : localFeedback.type === 'warn'
                ? 'bg-amber-950/30 border-amber-500/40 text-amber-200'
                : 'bg-rose-950/30 border-rose-500/40 text-rose-200'
            }`}
          >
            {localFeedback.text}
          </div>
        )}
      </form>

      {/* Cloud E2EE Vault Section */}
      <div className="border-t border-[#1F2A3C] pt-4 space-y-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-slate-200">
            <Cloud className="w-4 h-4 text-sky-400" />
            Google 帳號端對端加密金鑰同步
          </div>
          <span className="text-[11px] font-mono text-emerald-300/90 bg-emerald-950/40 border border-emerald-500/30 px-2 py-0.5 rounded">
            AES-256-GCM + PBKDF2
          </span>
        </div>

        <p className="text-slate-400 leading-relaxed">
          登入 Google 後，您可設定一組「金鑰保護密碼」，在瀏覽器本地以零知識端對端加密（PBKDF2 310,000 次 + AES-256-GCM）後再存入您專屬的雲端空間。資料庫僅存密文，開發者與其他使用者皆無法讀取；登出時將立即清除記憶體中的金鑰。
        </p>

        {!user ? (
          <div className="p-3 rounded-lg bg-[#0D131F] border border-[#1F2A3C] flex items-center justify-between gap-3 flex-wrap">
            <span className="text-slate-300">
              登入 Google 即可跨裝置加密儲存或載入先前填寫的 API 金鑰。
            </span>
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold rounded-lg bg-sky-500/15 border border-sky-400/50 text-sky-200 hover:bg-sky-500/25 transition-colors whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" />
              Google 登入
            </button>
          </div>
        ) : !webCryptoSupported ? (
          <div className="p-3 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              目前環境不支援瀏覽器 Web Crypto API（需要 HTTPS 或 localhost），為避免明文傳輸風險已停用雲端金鑰同步。
            </span>
          </div>
        ) : (
          <div className="space-y-3">
            {vaultPermissionError && (
              <div className="p-3 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 flex items-start gap-2 leading-relaxed">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{vaultPermissionError}</span>
              </div>
            )}

            {/* Unlock existing cloud vault */}
            {cloudVault && (
              <form
                onSubmit={handleUnlockCloud}
                className="p-3.5 rounded-lg bg-[#0D131F] border border-sky-500/30 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-sky-200 font-medium">
                    <Lock className="w-3.5 h-3.5 text-sky-400" />
                    <span>
                      雲端已儲存加密金鑰（{cloudVault.keyHint}
                      {cloudVault.updatedAtLabel ? ` · 更新於 ${cloudVault.updatedAtLabel}` : ''}）
                    </span>
                  </div>
                  {!confirmDeleteCloud ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCloud(true)}
                      className="text-slate-400 hover:text-rose-400 transition-colors"
                    >
                      刪除雲端金鑰
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-rose-300">確定永久刪除？</span>
                      <button
                        type="button"
                        disabled={deletingCloud}
                        onClick={() => void handleDeleteCloud()}
                        className="px-2 py-0.5 rounded bg-rose-600 text-white hover:bg-rose-500"
                      >
                        {deletingCloud ? '刪除中...' : '確認刪除'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCloud(false)}
                        className="text-slate-400 hover:text-slate-200"
                      >
                        取消
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={unlockPassphrase}
                    onChange={(e) => setUnlockPassphrase(e.target.value)}
                    placeholder="輸入您的保護密碼以解密載入"
                    autoComplete="current-password"
                    maxLength={128}
                    className="flex-1 px-3 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="submit"
                    disabled={unlocking || !unlockPassphrase}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 whitespace-nowrap"
                  >
                    {unlocking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                    解鎖載入
                  </button>
                </div>

                {unlockError && (
                  <p className="text-rose-300 leading-relaxed">{unlockError}</p>
                )}
              </form>
            )}

            {/* Save / Overwrite cloud vault */}
            <form
              onSubmit={handleSaveCloud}
              className="p-3.5 rounded-lg bg-[#0D131F] border border-[#1F2A3C] space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-200">
                  {cloudVault
                    ? '更新或覆寫雲端加密金鑰（忘記舊密碼時亦可直接覆寫）'
                    : '將上方 API 金鑰加密並儲存至雲端'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowPassphrases((p) => !p)}
                  className="text-slate-400 hover:text-slate-200 text-[11px]"
                >
                  {showPassphrases ? '隱藏密碼' : '顯示密碼'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type={showPassphrases ? 'text' : 'password'}
                  value={savePassphrase}
                  onChange={(e) => setSavePassphrase(e.target.value)}
                  placeholder="設定保護密碼（至少 8 碼）"
                  autoComplete="new-password"
                  maxLength={128}
                  className="px-3 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                />
                <input
                  type={showPassphrases ? 'text' : 'password'}
                  value={savePassphraseConfirm}
                  onChange={(e) => setSavePassphraseConfirm(e.target.value)}
                  placeholder="再次確認保護密碼"
                  autoComplete="new-password"
                  maxLength={128}
                  className="px-3 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>

              <button
                type="submit"
                disabled={savingCloud || !savePassphrase || !savePassphraseConfirm}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold rounded-lg bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                {savingCloud ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    加密同步中...
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    {cloudVault ? '加密更新雲端金鑰' : '加密儲存至我的 Google 帳號'}
                  </>
                )}
              </button>
            </form>

            {cloudFeedback && (
              <div
                className={`p-2.5 rounded-lg border leading-relaxed ${
                  cloudFeedback.type === 'success'
                    ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                    : 'bg-rose-950/30 border-rose-500/40 text-rose-200'
                }`}
              >
                {cloudFeedback.text}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
