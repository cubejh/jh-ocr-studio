export interface FreeModelOption {
  id: string;
  label: string;
}

/**
 * 未來若 Google AI Studio 更新或淘汰模型，直接修改下方清單與 DEFAULT_MODEL 即可。
 */
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

export const FREE_MODEL_OPTIONS: FreeModelOption[] = [
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite' },
  { id: 'gemini-3.5-flash', label: 'gemini-3.5-flash' },
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash' },
  { id: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite' },
  { id: 'gemini-2.5-flash-lite', label: 'gemini-2.5-flash-lite' },
  { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
];
