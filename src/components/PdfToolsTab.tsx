import React, { useRef, useState } from 'react';
import { saveBlobWithPicker } from '../utils/fileDownload';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Crop,
  Download,
  FileText,
  Layers,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { LogLevel } from '../types';
import {
  CropMarginPercent,
  getPdfPageCount,
  mergePdfFiles,
  parsePageRangeString,
  RenderedPageImage,
  renderPdfToPageImages,
  trimAndCropSinglePdf,
} from '../utils/pdfUtils';

interface PdfToolsTabProps {
  onLog: (level: LogLevel, message: string) => void;
}

interface MergePdfItem {
  id: string;
  file: File;
  pageCount: number;
  pageRange: string;
}

type PdfSubMode = 'merge' | 'crop';

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const PdfToolsTab: React.FC<PdfToolsTabProps> = ({ onLog }) => {
  const [mode, setMode] = useState<PdfSubMode>('merge');

  // --- Merge state ---
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const [mergeItems, setMergeItems] = useState<MergePdfItem[]>([]);
  const [mergeFilename, setMergeFilename] = useState('合併考卷.pdf');
  const [isMerging, setIsMerging] = useState(false);

  // --- Trim / Crop state ---
  const cropInputRef = useRef<HTMLInputElement | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropPages, setCropPages] = useState<RenderedPageImage[]>([]);
  const [selectedPageIndices, setSelectedPageIndices] = useState<number[]>([]);
  const [rangeInput, setRangeInput] = useState('');
  const [previewPageIdx, setPreviewPageIdx] = useState(0);
  const [margins, setMargins] = useState<CropMarginPercent>({
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  });
  const [isLoadingCropPdf, setIsLoadingCropPdf] = useState(false);
  const [isExportingCrop, setIsExportingCrop] = useState(false);

  // --- Merge handlers ---
  const handleAddMergeFiles = async (files: FileList | File[]) => {
    const pdfs = Array.from(files).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfs.length === 0) return;

    onLog('progress', `正在讀取 ${pdfs.length} 份 PDF 頁數資訊...`);
    const nextItems: MergePdfItem[] = [];
    for (const file of pdfs) {
      try {
        const count = await getPdfPageCount(file);
        nextItems.push({
          id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          file,
          pageCount: count,
          pageRange: `1-${count}`,
        });
      } catch (err) {
        onLog('error', `讀取 ${file.name} 失敗：${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setMergeItems((prev) => [...prev, ...nextItems]);
    onLog('info', `已加入 ${nextItems.length} 份 PDF 至合併佇列。`);
  };

  const moveMergeItem = (index: number, delta: -1 | 1) => {
    setMergeItems((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[target];
      copy[target] = temp;
      return copy;
    });
  };

  const handleRunMerge = async () => {
    if (mergeItems.length < 1) return;
    setIsMerging(true);
    try {
      const safeName = mergeFilename.trim().endsWith('.pdf')
        ? mergeFilename.trim()
        : `${mergeFilename.trim() || '合併檔案'}.pdf`;
      const result = await saveBlobWithPicker(
        async () => {
          onLog('progress', `正在合併 ${mergeItems.length} 份 PDF 檔案...`);
          const bytes = await mergePdfFiles(
            mergeItems.map((m) => ({ file: m.file, pageRange: m.pageRange }))
          );
          return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
        },
        safeName,
        'pdf'
      );
      if (result.outcome === 'cancelled') {
        onLog('info', '已取消儲存合併 PDF。');
        return;
      }
      onLog('success', `已儲存合併 PDF：${result.savedName}`);
    } catch (err) {
      onLog('error', `PDF 合併失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsMerging(false);
    }
  };

  // --- Single PDF Crop / Extract handlers ---
  const handleSelectCropFile = async (file: File) => {
    setIsLoadingCropPdf(true);
    setCropFile(file);
    setCropPages([]);
    setMargins({ top: 0, right: 0, bottom: 0, left: 0 });
    onLog('progress', `正在載入並渲染 ${file.name} 頁面縮圖...`);
    try {
      const rendered = await renderPdfToPageImages(file, 0.9, (curr, total) => {
        if (curr === 1 || curr === total || curr % 5 === 0) {
          onLog('progress', `渲染預覽頁 ${curr}/${total}...`);
        }
      });
      setCropPages(rendered);
      const allIndices = rendered.map((_, idx) => idx);
      setSelectedPageIndices(allIndices);
      setRangeInput(`1-${rendered.length}`);
      setPreviewPageIdx(0);
      onLog('success', `已載入 ${file.name}（共 ${rendered.length} 頁），可勾選頁面並設定裁切範圍。`);
    } catch (err) {
      onLog('error', `讀取 PDF 失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsLoadingCropPdf(false);
    }
  };

  const togglePageSelected = (idx: number) => {
    setSelectedPageIndices((prev) => {
      const next = prev.includes(idx)
        ? prev.filter((p) => p !== idx)
        : [...prev, idx].sort((a, b) => a - b);
      setRangeInput(next.map((p) => p + 1).join(', '));
      return next;
    });
  };

  const applyRangeInput = () => {
    if (cropPages.length === 0) return;
    const parsed = parsePageRangeString(rangeInput, cropPages.length);
    setSelectedPageIndices(parsed);
    onLog('info', `已依輸入範圍選取 ${parsed.length} 頁。`);
  };

  const handleExportCroppedPdf = async () => {
    if (!cropFile || selectedPageIndices.length === 0) return;
    setIsExportingCrop(true);
    try {
      const baseName = cropFile.name.replace(/\.pdf$/i, '');
      const outName = `${baseName}_剪裁.pdf`;
      const result = await saveBlobWithPicker(
        async () => {
          onLog('progress', `正在剪裁 ${cropFile.name}...`);
          const bytes = await trimAndCropSinglePdf(cropFile, selectedPageIndices, margins);
          return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
        },
        outName,
        'pdf'
      );
      if (result.outcome === 'cancelled') {
        onLog('info', '已取消儲存剪裁 PDF。');
        return;
      }
      onLog('success', `已儲存剪裁後 PDF：${result.savedName}`);
    } catch (err) {
      onLog('error', `PDF 剪裁失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsExportingCrop(false);
    }
  };

  const activePreviewPage = cropPages[previewPageIdx] || cropPages[0] || null;

  return (
    <div className="space-y-5">
      {/* Sub-mode segmented switcher */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-[#1F2A3C] rounded-lg">
          <button
            type="button"
            onClick={() => setMode('merge')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              mode === 'merge'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            合併多個 PDF
          </button>
          <button
            type="button"
            onClick={() => setMode('crop')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              mode === 'crop'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
            剪裁與擷取單一 PDF
          </button>
        </div>

        <span className="text-xs text-slate-400">
          所有 PDF 處理皆於瀏覽器本地端無損執行，不消耗模型額度
        </span>
      </div>

      {mode === 'merge' ? (
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                多份 PDF 整合合併
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                調整順序並可為每份檔案指定頁碼範圍（例如 1-3, 5），整合成單一 PDF
              </p>
            </div>
            <button
              type="button"
              onClick={() => mergeInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#161F30] border border-[#2A3950] text-slate-100 hover:bg-[#1E2A40] transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-sky-400" />
              新增 PDF 檔案
            </button>
            <input
              ref={mergeInputRef}
              type="file"
              multiple
              accept=".pdf,application/pdf"
              onChange={(e) => {
                if (e.target.files) void handleAddMergeFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
          </div>

          {mergeItems.length === 0 ? (
            <div
              onClick={() => mergeInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files.length > 0) {
                  void handleAddMergeFiles(e.dataTransfer.files);
                }
              }}
              className="cursor-pointer rounded-lg border border-dashed border-[#2A3950] bg-[#0B0F17] py-16 px-6 text-center hover:border-slate-500 transition-colors"
            >
              <Layers className="w-8 h-8 text-sky-400 mx-auto mb-3" />
              <div className="text-sm font-medium text-slate-200">
                點擊選取或拖曳多份 PDF 檔案至此
              </div>
              <p className="text-xs text-slate-500 mt-1">
                支援批次匯入與自由調整合併順序
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-[#1F2A3C] border border-[#1F2A3C] rounded-lg bg-[#0D131F]">
                {mergeItems.map((item, idx) => (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-slate-500 tabular-nums w-5">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <FileText className="w-4 h-4 text-rose-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-slate-100 font-medium truncate">
                          {item.file.name}
                        </div>
                        <div className="text-slate-400 tabular-nums mt-0.5">
                          共 {item.pageCount} 頁 · {formatBytes(item.file.size)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <label className="flex items-center gap-1.5 text-slate-400">
                        <span>頁碼範圍</span>
                        <input
                          type="text"
                          value={item.pageRange}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMergeItems((prev) =>
                              prev.map((m) =>
                                m.id === item.id ? { ...m, pageRange: val } : m
                              )
                            );
                          }}
                          placeholder={`1-${item.pageCount}`}
                          className="w-24 px-2 py-1 bg-[#0B0F17] border border-[#243248] rounded text-slate-100 font-mono text-xs focus:outline-none focus:border-sky-400"
                        />
                      </label>

                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveMergeItem(idx, -1)}
                        aria-label="上移"
                        className="p-1.5 rounded bg-[#161F30] text-slate-300 hover:text-white disabled:opacity-30"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === mergeItems.length - 1}
                        onClick={() => moveMergeItem(idx, 1)}
                        aria-label="下移"
                        className="p-1.5 rounded bg-[#161F30] text-slate-300 hover:text-white disabled:opacity-30"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setMergeItems((prev) => prev.filter((m) => m.id !== item.id))
                        }
                        aria-label="移除"
                        className="p-1.5 text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-[#1F2A3C]">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="whitespace-nowrap">輸出檔名</span>
                  <input
                    type="text"
                    value={mergeFilename}
                    onChange={(e) => setMergeFilename(e.target.value)}
                    className="w-60 px-3 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 font-mono text-xs focus:outline-none focus:border-sky-400"
                  />
                </label>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setMergeItems([])}
                    className="text-xs text-slate-400 hover:text-rose-400"
                  >
                    清空清單
                  </button>
                  <button
                    type="button"
                    disabled={isMerging || mergeItems.length === 0}
                    onClick={handleRunMerge}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 transition-colors whitespace-nowrap"
                  >
                    {isMerging ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        合併中...
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        合併並下載 PDF（{mergeItems.length} 份）
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Page selection thumbnails */}
          <section className="xl:col-span-7 bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  選擇要保留的頁面
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                  {cropFile
                    ? `${cropFile.name} · 已選 ${selectedPageIndices.length} / ${cropPages.length} 頁`
                    : '上傳單一 PDF 後可點選保留頁面並調整四邊裁切邊距'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => cropInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#161F30] border border-[#2A3950] text-slate-100 hover:bg-[#1E2A40] whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-sky-400" />
                {cropFile ? '更換 PDF' : '選擇 PDF 檔案'}
              </button>
              <input
                ref={cropInputRef}
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleSelectCropFile(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </div>

            {isLoadingCropPdf ? (
              <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
                <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
                <span className="text-sm">正在渲染頁面縮圖...</span>
              </div>
            ) : cropPages.length === 0 ? (
              <div
                onClick={() => cropInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
                    void handleSelectCropFile(file);
                  }
                }}
                className="cursor-pointer rounded-lg border border-dashed border-[#2A3950] bg-[#0B0F17] py-16 px-6 text-center hover:border-slate-500 transition-colors"
              >
                <Crop className="w-8 h-8 text-sky-400 mx-auto mb-3" />
                <div className="text-sm font-medium text-slate-200">
                  點擊選擇或拖曳單一 PDF 至此進行剪裁
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  支援擷取指定頁碼、移除多餘頁面與裁切頁首頁尾白邊
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="text"
                    value={rangeInput}
                    onChange={(e) => setRangeInput(e.target.value)}
                    placeholder="頁碼範圍，例如 1-3, 5"
                    className="flex-1 min-w-[160px] px-3 py-1.5 text-xs font-mono bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    onClick={applyRangeInput}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#161F30] border border-[#243248] text-slate-200 hover:bg-[#1E2A40]"
                  >
                    套用範圍
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const all = cropPages.map((_, i) => i);
                      setSelectedPageIndices(all);
                      setRangeInput(`1-${cropPages.length}`);
                    }}
                    className="px-3 py-1.5 text-xs text-slate-300 hover:text-white"
                  >
                    全選
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const inverted = cropPages
                        .map((_, i) => i)
                        .filter((i) => !selectedPageIndices.includes(i));
                      setSelectedPageIndices(inverted);
                      setRangeInput(inverted.map((i) => i + 1).join(', '));
                    }}
                    className="px-3 py-1.5 text-xs text-slate-300 hover:text-white"
                  >
                    反選
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[460px] overflow-y-auto pr-1">
                  {cropPages.map((page, idx) => {
                    const selected = selectedPageIndices.includes(idx);
                    const isPreviewing = previewPageIdx === idx;
                    return (
                      <div
                        key={page.pageIndex}
                        className={`rounded-lg border p-2 transition-colors ${
                          selected
                            ? 'bg-[#0D131F] border-sky-400/70'
                            : 'bg-[#0B0F17] border-[#1F2A3C] opacity-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewPageIdx(idx);
                            togglePageSelected(idx);
                          }}
                          className="w-full text-left space-y-1.5"
                        >
                          <div className="relative bg-white rounded overflow-hidden aspect-[3/4] flex items-center justify-center">
                            <img
                              src={page.dataUrl}
                              alt={`第 ${idx + 1} 頁縮圖`}
                              className="w-full h-full object-contain"
                            />
                            {selected && (
                              <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded bg-sky-500 text-slate-950 flex items-center justify-center">
                                <Check className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between text-[11px] tabular-nums">
                            <span className="font-mono text-slate-200">第 {idx + 1} 頁</span>
                            <span className={isPreviewing ? 'text-sky-400' : 'text-slate-500'}>
                              {isPreviewing ? '預覽中' : selected ? '保留' : '移除'}
                            </span>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          {/* Right: Visual Margin Crop Preview & Export */}
          <section className="xl:col-span-5 bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  頁面裁切框預覽（去除頁首頁尾／留白）
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  虛線框內為最終保留區域，套用於所有勾選頁面
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMargins({ top: 0, right: 0, bottom: 0, left: 0 })}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                重設
              </button>
            </div>

            {activePreviewPage ? (
              <div className="bg-[#0B0F17] border border-[#1F2A3C] rounded-lg p-3 flex items-center justify-center">
                <div className="relative inline-block max-h-[300px] overflow-hidden bg-white rounded">
                  <img
                    src={activePreviewPage.dataUrl}
                    alt="裁切預覽頁"
                    className="max-h-[300px] w-auto block select-none"
                  />
                  {/* Darkened trimmed margin overlays */}
                  <div
                    className="absolute inset-x-0 top-0 bg-slate-950/65 pointer-events-none"
                    style={{ height: `${margins.top}%` }}
                  />
                  <div
                    className="absolute inset-x-0 bottom-0 bg-slate-950/65 pointer-events-none"
                    style={{ height: `${margins.bottom}%` }}
                  />
                  <div
                    className="absolute left-0 bg-slate-950/65 pointer-events-none"
                    style={{
                      top: `${margins.top}%`,
                      bottom: `${margins.bottom}%`,
                      width: `${margins.left}%`,
                    }}
                  />
                  <div
                    className="absolute right-0 bg-slate-950/65 pointer-events-none"
                    style={{
                      top: `${margins.top}%`,
                      bottom: `${margins.bottom}%`,
                      width: `${margins.right}%`,
                    }}
                  />
                  {/* Active keep box outline */}
                  <div
                    className="absolute border-2 border-dashed border-sky-400 pointer-events-none"
                    style={{
                      top: `${margins.top}%`,
                      bottom: `${margins.bottom}%`,
                      left: `${margins.left}%`,
                      right: `${margins.right}%`,
                    }}
                  />
                </div>
              </div>
            ) : (
              <div className="h-56 rounded-lg bg-[#0B0F17] border border-[#1F2A3C] flex items-center justify-center text-xs text-slate-500">
                載入 PDF 後將顯示第 1 頁裁切視覺預覽
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              {(
                [
                  { key: 'top', label: '上方裁切' },
                  { key: 'bottom', label: '下方裁切（可去頁碼）' },
                  { key: 'left', label: '左側裁切' },
                  { key: 'right', label: '右側裁切' },
                ] as const
              ).map(({ key, label }) => (
                <label key={key} className="space-y-1">
                  <div className="flex items-center justify-between text-slate-300">
                    <span>{label}</span>
                    <span className="font-mono tabular-nums text-sky-300">
                      {margins[key]}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    step={1}
                    value={margins[key]}
                    onChange={(e) =>
                      setMargins((prev) => ({
                        ...prev,
                        [key]: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-sky-400"
                  />
                </label>
              ))}
            </div>

            <button
              type="button"
              disabled={!cropFile || selectedPageIndices.length === 0 || isExportingCrop}
              onClick={handleExportCroppedPdf}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 transition-colors"
            >
              {isExportingCrop ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  正在輸出剪裁後 PDF...
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  匯出剪裁後的 PDF（{selectedPageIndices.length} 頁）
                </>
              )}
            </button>
          </section>
        </div>
      )}
    </div>
  );
};
