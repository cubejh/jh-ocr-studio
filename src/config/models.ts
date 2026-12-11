export interface FreeModelOption {
  id: string;
  label: string;
}

/**
 * 預設與精選免費／高配額多模態 OCR 模型清單（皆支援圖片輸入，已排除淘汰或重複路由的舊型號）。
 */
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/**
 * 舊版或已淘汰並自動重導向的模型對應表，避免設定中出現重複模型。
 */
export const LEGACY_MODEL_REDIRECTS: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'gemini-3.5-flash': 'gemini-3.6-flash',
  'gemini-3.7-flash': 'gemini-3.8-flash',
  'gemini-3.1-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite-preview': 'gemini-3.5-flash-lite',
};

export function normalizeModelId(modelId: string | undefined): string {
  const trimmed = (modelId || '').trim();
  if (!trimmed) return DEFAULT_MODEL;
  return LEGACY_MODEL_REDIRECTS[trimmed.toLowerCase()] ?? trimmed;
}

export const FREE_MODEL_OPTIONS: FreeModelOption[] = [
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite · 輕量高配額' },
  { id: 'gemini-3.6-flash', label: 'gemini-3.6-flash · 穩定通用' },
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash · 高精度' },
  { id: 'gemini-3-flash-preview', label: 'gemini-3-flash-preview · 預覽版' },
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen · 新一代' },
  { id: 'gemma-4-31b-it', label: 'gemma-4-31b-it · 開源視覺' },
  { id: 'gemma-4-26b-a4b-it', label: 'gemma-4-26b-a4b-it · 開源高速' },
  { id: 'gemma-3-27b-it', label: 'gemma-3-27b-it · 開源備用' },
];
