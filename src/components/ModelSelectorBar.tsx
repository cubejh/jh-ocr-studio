import React, { useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { FREE_MODEL_OPTIONS, FreeModelOption } from '../types';
import { fetchAvailableModels } from '../services/ocrApi';

interface ModelSelectorBarProps {
  apiKey: string;
  selectedModel: string;
  useCustomModel: boolean;
  customModelName: string;
  onSelectPreset: (modelId: string) => void;
  onToggleCustom: (useCustom: boolean) => void;
  onCustomModelChange: (val: string) => void;
  onModelsRefreshed?: (count: number, errorMessage?: string) => void;
}

const CUSTOM_SENTINEL = '__custom__';

export const ModelSelectorBar: React.FC<ModelSelectorBarProps> = ({
  apiKey,
  selectedModel,
  useCustomModel,
  customModelName,
  onSelectPreset,
  onToggleCustom,
  onCustomModelChange,
  onModelsRefreshed,
}) => {
  const [liveModels, setLiveModels] = useState<FreeModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  const mergedOptions: FreeModelOption[] = React.useMemo(() => {
    const map = new Map<string, FreeModelOption>();
    for (const opt of FREE_MODEL_OPTIONS) {
      map.set(opt.id, opt);
    }
    for (const live of liveModels) {
      if (!map.has(live.id)) {
        map.set(live.id, live);
      }
    }
    return Array.from(map.values());
  }, [liveModels]);

  const currentDropdownValue = useCustomModel
    ? CUSTOM_SENTINEL
    : mergedOptions.some((o) => o.id === selectedModel)
    ? selectedModel
    : CUSTOM_SENTINEL;

  const handleRefreshModels = async () => {
    if (!apiKey.trim()) {
      onModelsRefreshed?.(0, '請先設定您的個人 Gemini API 金鑰，再偵測可用模型。');
      return;
    }
    setLoadingModels(true);
    try {
      const discovered = await fetchAvailableModels(apiKey);
      setLiveModels(discovered);
      onModelsRefreshed?.(discovered.length);
    } catch (err) {
      onModelsRefreshed?.(
        0,
        err instanceof Error ? err.message : '偵測可用模型失敗，請確認您的 API 金鑰。'
      );
    } finally {
      setLoadingModels(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <label
          htmlFor="ocr-model-select"
          className="text-sm font-medium text-slate-200"
        >
          辨識模型選擇
        </label>
        <button
          type="button"
          disabled={loadingModels}
          onClick={handleRefreshModels}
          className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 disabled:opacity-50 transition-colors whitespace-nowrap"
        >
          {loadingModels ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          偵測可用模型
        </button>
      </div>

      <select
        id="ocr-model-select"
        value={currentDropdownValue}
        onChange={(e) => {
          const val = e.target.value;
          if (val === CUSTOM_SENTINEL) {
            onToggleCustom(true);
          } else {
            onToggleCustom(false);
            onSelectPreset(val);
          }
        }}
        className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0B0F17] border border-[#2A3950] rounded-lg text-slate-100 focus:outline-none focus:border-sky-400"
      >
        {mergedOptions.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.label}
          </option>
        ))}
        <option value={CUSTOM_SENTINEL}>其他（自行輸入模型名稱）</option>
      </select>

      {useCustomModel && (
        <input
          type="text"
          value={customModelName}
          onChange={(e) => onCustomModelChange(e.target.value)}
          placeholder="請輸入模型名稱，例如：gemini-3.5-flash-lite"
          maxLength={120}
          className="w-full px-3.5 py-2 text-sm font-mono bg-[#0B0F17] border border-[#2A3950] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
        />
      )}
    </div>
  );
};
