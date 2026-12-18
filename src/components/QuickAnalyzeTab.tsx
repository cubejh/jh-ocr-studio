import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { saveBlobWithPicker } from '../utils/fileDownload';
import {
  Check,
  Clipboard,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  Play,
  Trash2,
  Upload,
} from 'lucide-react';
import { CustomPromptItem, DocxStyleOptions, LogLevel } from '../types';
import { buildComposedPrompt, SUPPORT_PROMPTS } from '../utils/prompts';
import { readImageFileAsPage } from '../utils/pdfUtils';
import { generateMathDocxBlob } from '../utils/docxGenerator';
import { OcrApiError, quickAnalyzeImage } from '../services/ocrApi';
import { ModelSelectorBar } from './ModelSelectorBar';

interface QuickAnalyzeTabProps {
  apiKey: string;
  onOpenApiKeySettings: () => void;
  selectedModel: string;
  useCustomModel: boolean;
  customModelName: string;
  onSelectPresetModel: (id: string) => void;
  onToggleCustomModel: (useCustom: boolean) => void;
  onCustomModelChange: (val: string) => void;
  styleOptions: DocxStyleOptions;
  basePromptText: string;
  savedPrompts: CustomPromptItem[];
  onLog: (level: LogLevel, message: string) => void;
  onQuotaExceeded: (modelName: string, message: string) => void;
}

export const QuickAnalyzeTab: React.FC<QuickAnalyzeTabProps> = ({
  apiKey,
  onOpenApiKeySettings,
  selectedModel,
  useCustomModel,
  customModelName,
  onSelectPresetModel,
  onToggleCustomModel,
  onCustomModelChange,
  styleOptions,
  basePromptText,
  savedPrompts,
  onLog,
  onQuotaExceeded,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pastedImage, setPastedImage] = useState<{
    dataUrl: string;
    base64: string;
    mimeType: string;
    width: number;
    height: number;
    sourceName: string;
  } | null>(null);

  const [autoAnalyzeOnPaste, setAutoAnalyzeOnPaste] = useState(false);
  const [markedOnly, setMarkedOnly] = useState(false);
  const [generateSolutions, setGenerateSolutions] = useState(false);
  const [ignoreHandwriting, setIgnoreHandwriting] = useState(false);
  const [appendPrompt, setAppendPrompt] = useState('');
  const [resultText, setResultText] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [copied, setCopied] = useState(false);

  const activeModel = useCustomModel ? customModelName.trim() : selectedModel;

  const composedPrompt = useMemo(
    () =>
      buildComposedPrompt(
        {
          markedOnly,
          generateSolutions,
          mergeQA: false,
          ignoreHandwriting,
          extractFigures: false,
        },
        appendPrompt,
        basePromptText
      ),
    [markedOnly, generateSolutions, ignoreHandwriting, appendPrompt, basePromptText]
  );

  const runQuickOcr = useCallback(
    async (imagePayload: { base64: string; mimeType: string; sourceName: string }) => {
      if (!apiKey.trim()) {
        onLog('error', 'Missing Gemini API key. Please enter your API key in Settings.');
        onOpenApiKeySettings();
        return;
      }
      if (!activeModel) {
        onLog('error', 'No model selected. Pick a model or enter a custom model ID.');
        return;
      }
      setIsAnalyzing(true);
      onLog('progress', `Quick Analyze: calling ${activeModel} for ${imagePayload.sourceName}...`);
      try {
        const res = await quickAnalyzeImage(
          {
            model: activeModel,
            prompt: composedPrompt,
            mimeType: imagePayload.mimeType,
            data: imagePayload.base64,
          },
          apiKey
        );
        setResultText(res.text);
        onLog('success', `Quick Analyze completed (${res.text.length} chars).`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          err instanceof OcrApiError &&
          (err.code === 'QUOTA_EXCEEDED' || err.code === 'MODEL_NOT_FOUND')
        ) {
          onQuotaExceeded(activeModel, msg);
          onLog('error', `[${err.code}] ${msg}`);
        } else {
          onLog('error', `Quick Analyze failed: ${msg}`);
        }
      } finally {
        setIsAnalyzing(false);
      }
    },
    [activeModel, apiKey, composedPrompt, onLog, onOpenApiKeySettings, onQuotaExceeded]
  );

  const ingestImageFile = useCallback(
    async (file: File, label: string) => {
      try {
        onLog('info', `Loaded image: ${label}`);
        const normalized = await readImageFileAsPage(file, 0);
        const nextImg = {
          dataUrl: normalized.dataUrl,
          base64: normalized.base64,
          mimeType: normalized.mimeType,
          width: normalized.width,
          height: normalized.height,
          sourceName: label,
        };
        setPastedImage(nextImg);
        if (autoAnalyzeOnPaste) {
          await runQuickOcr(nextImg);
        }
      } catch (err) {
        onLog('error', `Failed to read image: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [autoAnalyzeOnPaste, onLog, runQuickOcr]
  );

  // Global Ctrl+V / Cmd+V listener while this tab is mounted
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      // Allow normal text pasting inside text inputs / textareas if there is no image in clipboard
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            const file = new File([blob], `剪貼簿截圖_${Date.now()}.png`, {
              type: blob.type || 'image/png',
            });
            void ingestImageFile(file, '剪貼簿圖片');
            return;
          }
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [ingestImageFile]);

  const handleReadClipboardButton = async () => {
    try {
      if (!navigator.clipboard || !navigator.clipboard.read) {
        onLog('warn', 'Clipboard read button not supported; press Ctrl+V / Cmd+V instead.');
        return;
      }
      const clipboardItems = await navigator.clipboard.read();
      for (const item of clipboardItems) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const file = new File([blob], `剪貼簿截圖_${Date.now()}.png`, {
            type: imgType,
          });
          await ingestImageFile(file, 'clipboard-image.png');
          return;
        }
      }
      onLog('warn', 'No image found in clipboard.');
    } catch (err) {
      onLog(
        'warn',
        `Clipboard access denied; press Ctrl+V / Cmd+V (${err instanceof Error ? err.message : ''})`
      );
    }
  };

  const handleCopyResult = async () => {
    if (!resultText) return;
    await navigator.clipboard.writeText(resultText);
    setCopied(true);
    onLog('info', 'Copied Quick Analyze result to clipboard.');
    setTimeout(() => setCopied(false), 1800);
  };

  const handleExportQuickDocx = async () => {
    if (!resultText.trim()) return;
    try {
      const defaultName = `快速分析_${new Date().toISOString().slice(0, 10)}.docx`;
      const result = await saveBlobWithPicker(
        () => generateMathDocxBlob(resultText, [], styleOptions),
        defaultName,
        'docx'
      );
      if (result.outcome === 'cancelled') {
        onLog('info', 'Save cancelled.');
        return;
      }
      onLog('success', `Saved ${result.savedName}`);
    } catch (err) {
      onLog('error', `DOCX export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Clipboard Paste Area & Options */}
      <div className="xl:col-span-5 space-y-5">
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                剪貼簿快速貼圖區
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                截圖後直接按 Ctrl+V 貼上
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAnalyzeOnPaste}
                onChange={(e) => setAutoAnalyzeOnPaste(e.target.checked)}
                className="accent-sky-400"
              />
              貼上後自動分析
            </label>
          </div>

          {!pastedImage ? (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file && file.type.startsWith('image/')) {
                  void ingestImageFile(file, file.name);
                }
              }}
              className="rounded-lg border border-dashed border-[#2A3950] bg-[#0B0F17] p-8 text-center space-y-4"
            >
              <ImageIcon className="w-9 h-9 text-sky-400 mx-auto" />
              <div className="space-y-1">
                <div className="text-sm font-medium text-slate-200">
                  按下 <kbd className="px-1.5 py-0.5 text-xs font-mono bg-[#161F30] border border-[#2A3950] rounded">Ctrl+V</kbd> 或 <kbd className="px-1.5 py-0.5 text-xs font-mono bg-[#161F30] border border-[#2A3950] rounded">Cmd+V</kbd> 貼上截圖
                </div>
                <p className="text-xs text-slate-500">
                  可貼上截圖或拖曳圖片至此
                </p>
              </div>
              <div className="flex items-center justify-center gap-2.5 flex-wrap pt-1">
                <button
                  type="button"
                  onClick={handleReadClipboardButton}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap"
                >
                  <Clipboard className="w-3.5 h-3.5" />
                  從剪貼簿讀取圖片
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#161F30] border border-[#243248] text-slate-200 hover:bg-[#1E2A40] transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  或選擇圖片檔
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-lg bg-[#0B0F17] border border-[#1F2A3C] p-3 flex items-center justify-center max-h-72 overflow-hidden">
                <img
                  src={pastedImage.dataUrl}
                  alt="剪貼簿貼上之題目圖片"
                  className="max-h-64 max-w-full object-contain rounded"
                />
              </div>
              <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                <span>
                  {pastedImage.sourceName} · {pastedImage.width} × {pastedImage.height} px
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleReadClipboardButton}
                    className="text-sky-400 hover:text-sky-300"
                  >
                    貼上新圖
                  </button>
                  <button
                    type="button"
                    onClick={() => setPastedImage(null)}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    清除
                  </button>
                </div>
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void ingestImageFile(file, file.name);
              e.target.value = '';
            }}
            className="hidden"
          />
        </section>

        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
          <ModelSelectorBar
            apiKey={apiKey}
            selectedModel={selectedModel}
            useCustomModel={useCustomModel}
            customModelName={customModelName}
            onSelectPreset={onSelectPresetModel}
            onToggleCustom={onToggleCustomModel}
            onCustomModelChange={onCustomModelChange}
            onModelsRefreshed={(count, errorMessage) => {
              if (errorMessage) {
                onLog('warn', `Model discovery failed: ${errorMessage}`);
                return;
              }
              onLog(
                count > 0 ? 'success' : 'warn',
                count > 0
                  ? `Discovered ${count} available model(s) from Gemini API.`
                  : 'No additional models discovered; keeping default list.'
              );
            }}
          />

          <div className="border-t border-[#1F2A3C] pt-4 space-y-2.5">
            <div className="text-sm font-medium text-slate-200">快速分析選項</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[#1F2A3C] bg-[#0D131F] text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={markedOnly}
                  onChange={(e) => setMarkedOnly(e.target.checked)}
                  className="accent-sky-400"
                />
                <span>{SUPPORT_PROMPTS.markedOnly.label}</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[#1F2A3C] bg-[#0D131F] text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={generateSolutions}
                  onChange={(e) => setGenerateSolutions(e.target.checked)}
                  className="accent-sky-400"
                />
                <span>{SUPPORT_PROMPTS.generateSolutions.label}</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[#1F2A3C] bg-[#0D131F] text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ignoreHandwriting}
                  onChange={(e) => setIgnoreHandwriting(e.target.checked)}
                  className="accent-sky-400"
                />
                <span>{SUPPORT_PROMPTS.ignoreHandwriting.label}</span>
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-300">
                補充 Prompt
              </label>
              {savedPrompts.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const picked = savedPrompts.find((p) => p.id === e.target.value);
                    if (picked) {
                      setAppendPrompt((prev) =>
                        prev.trim() ? `${prev.trim()}\n${picked.content}` : picked.content
                      );
                    }
                    e.target.value = '';
                  }}
                  className="text-xs bg-[#0B0F17] border border-[#243248] rounded px-2 py-1 text-slate-300"
                >
                  <option value="">＋ 插入已儲存 Prompt</option>
                  {savedPrompts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <textarea
              rows={2}
              value={appendPrompt}
              onChange={(e) => setAppendPrompt(e.target.value)}
              maxLength={2000}
              placeholder="輸入額外要求，例如：只輸出數學算式、省略選項..."
              className="w-full px-3 py-2 text-xs bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!pastedImage || isAnalyzing}
              onClick={() => pastedImage && void runQuickOcr(pastedImage)}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  辨識文字中...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  立即分析文字
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* Right: Extracted Text Display Ready for Copy */}
      <div className="xl:col-span-7">
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 min-h-[560px] flex flex-col space-y-4">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#1F2A3C] flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                快速擷取文字結果
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                {resultText
                  ? `已辨識 ${resultText.length} 字`
                  : '辨識結果將顯示於此'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!resultText}
                onClick={handleExportQuickDocx}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#161F30] border border-[#243248] text-slate-200 hover:bg-[#1E2A40] disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                另存 .docx
              </button>
              <button
                type="button"
                disabled={!resultText}
                onClick={handleCopyResult}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    已複製到剪貼簿
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    一鍵複製全文
                  </>
                )}
              </button>
            </div>
          </div>

          {isAnalyzing ? (
            <div className="flex-1 flex flex-col items-center justify-center py-20 text-slate-400 gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
              <span className="text-sm">正在使用 {activeModel} 快速擷取文字...</span>
            </div>
          ) : (
            <textarea
              value={resultText}
              onChange={(e) => setResultText(e.target.value)}
              placeholder="貼上截圖後，辨識結果會自動出現在這裡供您直接複製..."
              className="flex-1 w-full min-h-[430px] p-4 rounded-lg bg-[#0B0F17] border border-[#1F2A3C] text-sm font-mono text-slate-100 leading-relaxed placeholder:text-slate-600 focus:outline-none focus:border-sky-400 resize-y"
            />
          )}
        </section>
      </div>
    </div>
  );
};
