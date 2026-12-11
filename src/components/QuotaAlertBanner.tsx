import React from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { FREE_MODEL_OPTIONS, QuotaAlertState } from '../types';

interface QuotaAlertBannerProps {
  alert: QuotaAlertState;
  onSwitchModel: (modelId: string) => void;
  onEnableCustomModel: () => void;
  onDismiss: () => void;
}

export const QuotaAlertBanner: React.FC<QuotaAlertBannerProps> = ({
  alert,
  onSwitchModel,
  onEnableCustomModel,
  onDismiss,
}) => {
  if (!alert.visible) return null;

  const alternatives = FREE_MODEL_OPTIONS.filter(
    (m) => m.id !== alert.failedModel
  ).slice(0, 3);

  return (
    <div
      role="alert"
      className="bg-amber-950/50 border border-amber-500/50 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="text-sm font-semibold text-amber-200">
            您的 API 金鑰目前額度不足或不支援此模型（{alert.failedModel}）
          </div>
          <p className="text-xs text-amber-100/80 leading-relaxed">
            {alert.message}
          </p>
        </div>
      </div>

      <div className="flex items-center flex-wrap gap-2 shrink-0">
        {alternatives.map((alt) => (
          <button
            key={alt.id}
            type="button"
            onClick={() => {
              onSwitchModel(alt.id);
              onDismiss();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-400 text-slate-950 hover:bg-amber-300 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            改用 {alt.id}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            onEnableCustomModel();
            onDismiss();
          }}
          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#161F30] border border-amber-500/40 text-amber-100 hover:bg-[#1E2A40] transition-colors whitespace-nowrap shrink-0"
        >
          自行輸入其他模型
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="關閉提醒"
          className="p-1.5 text-amber-200/70 hover:text-amber-100 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
