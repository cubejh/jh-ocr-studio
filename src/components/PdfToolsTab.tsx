import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  FileText,
  Layers,
  Loader2,
  Scissors,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { LogLevel } from '../types';
import { saveBlobWithPicker } from '../utils/fileDownload';
import {
  extractPdfPages,
  getPdfPageCount,
  mergePdfFiles,
  parsePageRangeString,
  RenderedPageImage,
  renderPdfToPageImages,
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

type PdfSubMode = 'split' | 'merge';

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const PdfToolsTab: React.FC<PdfToolsTabProps> = ({ onLog }) => {
  const [mode, setMode] = useState<PdfSubMode>('split');

  // --- Split / Extract pages state ---
  const splitInputRef = useRef<HTMLInputElement | null>(null);
  const [splitFile, setSplitFile] = useState<File | null>(null);
  const [splitPages, setSplitPages] = useState<RenderedPageImage[]>([]);
  const [selectedPageIndices, setSelectedPageIndices] = useState<number[]>([]);
  const [rangeInput, setRangeInput] = useState('');
  const [splitFilename, setSplitFilename] = useState('');
  const [zoomPageIdx, setZoomPageIdx] = useState<number | null>(null);
  const [isLoadingSplitPdf, setIsLoadingSplitPdf] = useState(false);
  const [isExportingSplit, setIsExportingSplit] = useState(false);

  // --- Merge state ---
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const [mergeItems, setMergeItems] = useState<MergePdfItem[]>([]);
  const [mergeFilename, setMergeFilename] = useState('合併檔案.pdf');
  const [isMerging, setIsMerging] = useState(false);

  // --- Split / Extract handlers ---
  const handleSelectSplitFile = async (file: File) => {
    setIsLoadingSplitPdf(true);
    setSplitFile(file);
    setSplitPages([]);
    setZoomPageIdx(null);
    const baseName = file.name.replace(/\.pdf$/i, '');
    setSplitFilename(`${baseName}_分割.pdf`);
    onLog('progress', `Loading PDF thumbnails: ${file.name}...`);
    try {
      const rendered = await renderPdfToPageImages(file, 0.9, (curr, total) => {
        if (curr === 1 || curr === total || curr % 5 === 0) {
          onLog('progress', `Rendered preview page ${curr}/${total} of ${file.name}`);
        }
      });
      setSplitPages(rendered);
      const allIndices = rendered.map((_, idx) => idx);
      setSelectedPageIndices(allIndices);
      setRangeInput(`1-${rendered.length}`);
      onLog('success', `Loaded ${file.name} (${rendered.length} page(s)).`);
    } catch (err) {
      onLog('error', `Failed to load PDF: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsLoadingSplitPdf(false);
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
    if (splitPages.length === 0) return;
    const parsed = parsePageRangeString(rangeInput, splitPages.length);
    setSelectedPageIndices(parsed);
    onLog('info', `Selected ${parsed.length} page(s).`);
  };

  const handleExportSplitPdf = async () => {
    if (!splitFile || selectedPageIndices.length === 0) return;
    setIsExportingSplit(true);
    try {
      const rawName = splitFilename.trim() || `${splitFile.name.replace(/\.pdf$/i, '')}_分割.pdf`;
      const outName = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`;
      const result = await saveBlobWithPicker(
        async () => {
          onLog('progress', `Extracting ${selectedPageIndices.length} selected page(s)...`);
          const bytes = await extractPdfPages(splitFile, selectedPageIndices);
          return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
        },
        outName,
        'pdf'
      );
      if (result.outcome === 'cancelled') {
        onLog('info', 'Save cancelled.');
        return;
      }
      onLog('success', `Saved ${result.savedName} (${selectedPageIndices.length} page(s))`);
    } catch (err) {
      onLog('error', `PDF split failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsExportingSplit(false);
    }
  };

  // --- Merge handlers ---
  const handleAddMergeFiles = async (files: FileList | File[]) => {
    const pdfs = Array.from(files).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfs.length === 0) return;

    onLog('progress', `Reading page counts for ${pdfs.length} PDF file(s)...`);
    const nextItems: MergePdfItem[] = [];
    for (let i = 0; i < pdfs.length; i++) {
      const file = pdfs[i];
      try {
        const count = await getPdfPageCount(file);
        nextItems.push({
          id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          file,
          pageCount: count,
          pageRange: `1-${count}`,
        });
      } catch (err) {
        onLog(
          'error',
          `[${i + 1}/${pdfs.length}] Failed to read ${file.name}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }
    setMergeItems((prev) => [...prev, ...nextItems]);
    onLog('info', `Added ${nextItems.length} PDF file(s) to merge queue.`);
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
      const safeName = mergeFilename.trim().toLowerCase().endsWith('.pdf')
        ? mergeFilename.trim()
        : `${mergeFilename.trim() || '合併檔案'}.pdf`;
      const result = await saveBlobWithPicker(
        async () => {
          onLog('progress', `Merging ${mergeItems.length} PDF file(s)...`);
          const bytes = await mergePdfFiles(
            mergeItems.map((m) => ({ file: m.file, pageRange: m.pageRange }))
          );
          return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
        },
        safeName,
        'pdf'
      );
      if (result.outcome === 'cancelled') {
        onLog('info', 'Save cancelled.');
        return;
      }
      onLog('success', `Saved merged PDF: ${result.savedName}`);
    } catch (err) {
      onLog('error', `PDF merge failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsMerging(false);
    }
  };

  const zoomPage = zoomPageIdx !== null ? splitPages[zoomPageIdx] ?? null : null;

  return (
    <div className="space-y-5">
      {/* Sub-mode segmented switcher */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-[#1F2A3C] rounded-lg">
          <button
            type="button"
            onClick={() => setMode('split')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              mode === 'split'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            分割與挑選頁面
          </button>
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
        </div>
      </div>

      {mode === 'split' ? (
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                勾選需要的頁面並整合輸出
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                {splitFile
                  ? `${splitFile.name} · 已選 ${selectedPageIndices.length} / ${splitPages.length} 頁`
                  : '載入 PDF 後列出所有頁面，勾選要保留的頁次整合成一份新 PDF'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => splitInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#161F30] border border-[#2A3950] text-slate-100 hover:bg-[#1E2A40] whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-sky-400" />
              {splitFile ? '更換 PDF' : '選擇 PDF 檔案'}
            </button>
            <input
              ref={splitInputRef}
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleSelectSplitFile(file);
                e.target.value = '';
              }}
              className="hidden"
            />
          </div>

          {isLoadingSplitPdf ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
              <span className="text-sm">正在載入頁面縮圖...</span>
            </div>
          ) : splitPages.length === 0 ? (
            <div
              onClick={() => splitInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
                  void handleSelectSplitFile(file);
                }
              }}
              className="cursor-pointer rounded-lg border border-dashed border-[#2A3950] bg-[#0B0F17] py-16 px-6 text-center hover:border-slate-500 transition-colors"
            >
              <Scissors className="w-8 h-8 text-sky-400 mx-auto mb-3" />
              <div className="text-sm font-medium text-slate-200">
                點擊選擇或拖曳 PDF 檔案至此
              </div>
              <p className="text-xs text-slate-500 mt-1">
                列出所有頁面縮圖，自由勾選後整合為單一 PDF
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="text"
                  value={rangeInput}
                  onChange={(e) => setRangeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyRangeInput();
                    }
                  }}
                  placeholder="輸入頁碼，例如 1-3, 5, 8"
                  className="flex-1 min-w-[180px] max-w-sm px-3 py-1.5 text-xs font-mono bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 focus:outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  onClick={applyRangeInput}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#161F30] border border-[#243248] text-slate-200 hover:bg-[#1E2A40]"
                >
                  套用頁碼
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const all = splitPages.map((_, i) => i);
                    setSelectedPageIndices(all);
                    setRangeInput(`1-${splitPages.length}`);
                  }}
                  className="px-3 py-1.5 text-xs text-slate-300 hover:text-white"
                >
                  全選
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPageIndices([]);
                    setRangeInput('');
                  }}
                  className="px-3 py-1.5 text-xs text-slate-300 hover:text-white"
                >
                  全不選
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const inverted = splitPages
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

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 max-h-[540px] overflow-y-auto pr-1">
                {splitPages.map((page, idx) => {
                  const selected = selectedPageIndices.includes(idx);
                  return (
                    <div
                      key={page.pageIndex}
                      className={`group relative rounded-lg border p-2 transition-colors ${
                        selected
                          ? 'bg-[#0D131F] border-sky-400/75'
                          : 'bg-[#0B0F17] border-[#1F2A3C] opacity-55 hover:opacity-85'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => togglePageSelected(idx)}
                        className="w-full text-left space-y-2"
                      >
                        <div className="relative bg-white rounded overflow-hidden aspect-[3/4] flex items-center justify-center">
                          <img
                            src={page.dataUrl}
                            alt={`第 ${idx + 1} 頁`}
                            className="w-full h-full object-contain"
                          />
                          <span
                            className={`absolute top-1.5 right-1.5 w-5 h-5 rounded flex items-center justify-center border transition-colors ${
                              selected
                                ? 'bg-sky-500 border-sky-400 text-slate-950'
                                : 'bg-slate-900/70 border-slate-500 text-transparent'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className="font-mono text-slate-200">第 {idx + 1} 頁</span>
                          <span className={selected ? 'text-sky-400' : 'text-slate-500'}>
                            {selected ? '已勾選' : '未選'}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setZoomPageIdx(idx);
                        }}
                        aria-label={`放大預覽第 ${idx + 1} 頁`}
                        className="absolute top-3.5 left-3.5 p-1 rounded bg-slate-900/75 text-slate-200 hover:bg-slate-900 opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-[#1F2A3C]">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="whitespace-nowrap">輸出檔名</span>
                  <input
                    type="text"
                    value={splitFilename}
                    onChange={(e) => setSplitFilename(e.target.value)}
                    className="w-64 px-3 py-2 bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 font-mono text-xs focus:outline-none focus:border-sky-400"
                  />
                </label>

                <button
                  type="button"
                  disabled={!splitFile || selectedPageIndices.length === 0 || isExportingSplit}
                  onClick={handleExportSplitPdf}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  {isExportingSplit ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      正在整合輸出...
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      整合並下載 PDF · {selectedPageIndices.length} 頁
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                多份 PDF 整合合併
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                調整檔案順序並可指定各檔頁碼範圍，整合成單一 PDF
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
                        合併並下載 PDF · {mergeItems.length} 份
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* Zoom preview modal for inspecting page details before ticking */}
      {zoomPage && zoomPageIdx !== null && (
        <div
          onClick={() => setZoomPageIdx(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-[#243248] rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1F2A3C]">
              <span className="text-sm font-semibold text-slate-100">
                第 {zoomPageIdx + 1} 頁預覽
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => togglePageSelected(zoomPageIdx)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                    selectedPageIndices.includes(zoomPageIdx)
                      ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                      : 'bg-[#161F30] border border-[#2A3950] text-slate-200 hover:bg-[#1E2A40]'
                  }`}
                >
                  {selectedPageIndices.includes(zoomPageIdx) ? '已勾選' : '勾選此頁'}
                </button>
                <button
                  type="button"
                  onClick={() => setZoomPageIdx(null)}
                  aria-label="關閉預覽"
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto bg-[#0B0F17] flex justify-center">
              <img
                src={zoomPage.dataUrl}
                alt={`第 ${zoomPageIdx + 1} 頁放大預覽`}
                className="max-w-full max-h-[75vh] object-contain bg-white rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
