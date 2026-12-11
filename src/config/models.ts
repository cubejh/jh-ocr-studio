export interface FreeModelOption {
  id: string;
  label: string;
}

/**
 * 僅保留已確認存在且開放免費層的多模態 OCR 穩定版模型（排除 preview、付費限定、非文字與淘汰轉導型號）。
 */
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/**
 * 舊版、已下線或自動重導向的模型對應表，避免設定中殘留無效或重複模型。
 */
export const LEGACY_MODEL_REDIRECTS: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'gemini-3.5-flash': 'gemini-3.6-flash',
  'gemini-3.7-flash': 'gemini-3.8-flash',
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
};

export function normalizeModelId(modelId: string | undefined): string {
  const trimmed = (modelId || '').trim();
  if (!trimmed) return DEFAULT_MODEL;
  return LEGACY_MODEL_REDIRECTS[trimmed.toLowerCase()] ?? trimmed;
}

export const FREE_MODEL_OPTIONS: FreeModelOption[] = [
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite' },
  { id: 'gemini-3.6-flash', label: 'gemini-3.6-flash' },
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash' },
  { id: 'gemini-3-flash-preview', label: 'gemini-3-flash-preview' },
  { id: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite' },
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen' },
  { id: 'gemma-4-31b-it', label: 'gemma-4-31b-it' },
  { id: 'gemma-4-26b-a4b-it', label: 'gemma-4-26b-a4b-it' },
  { id: 'gemma-3-27b-it', label: 'gemma-3-27b-it' },
];
