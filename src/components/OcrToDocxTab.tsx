import React, { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { saveBlobWithPicker } from '../utils/fileDownload';
import {
  Archive,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileImage,
  FileText,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CroppedFigureAsset,
  CustomPromptItem,
  DocxStyleOptions,
  LogLevel,
  OcrOutputDocument,
  OcrPromptFlags,
} from '../types';
import { buildComposedPrompt, SUPPORT_PROMPTS } from '../utils/prompts';
import {
  cropFigureFromPage,
  cropFiguresFromPdfHighRes,
  readImageFileAsPage,
  RenderedPageImage,
  renderPdfToPageImages,
} from '../utils/pdfUtils';
import { generateMathDocxBlob } from '../utils/docxGenerator';
import { analyzeOcrPages, OcrApiError } from '../services/ocrApi';
import { ModelSelectorBar } from './ModelSelectorBar';

interface OcrToDocxTabProps {
  apiKey: string;
  onOpenApiKeySettings: () => void;
  selectedModel: string;
  useCustomModel: boolean;
  customModelName: string;
  onSelectPresetModel: (id: string) => void;
  onToggleCustomModel: (useCustom: boolean) => void;
  onCustomModelChange: (val: string) => void;
  flags: OcrPromptFlags;
  onFlagsChange: (next: OcrPromptFlags) => void;
  styleOptions: DocxStyleOptions;
  onStyleOptionsChange: (next: DocxStyleOptions) => void;
  basePromptText: string;
  appendPrompt: string;
  onAppendPromptChange: (val: string) => void;
  savedPrompts: CustomPromptItem[];
  isSignedIn: boolean;
  onSavePromptSnippet: (title: string, content: string) => Promise<void>;
  onLog: (level: LogLevel, message: string) => void;
  onQuotaExceeded: (modelName: string, message: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function stripExt(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '');
}

const DEFAULT_PAGES_PER_BATCH = 8;
const MAX_BATCH_BASE64_CHARS = 16_000_000; // Hard safety cap below Gemini's 20MB inline request limit

function buildOcrBatches(
  pages: RenderedPageImage[],
  enableBatching: boolean,
  pagesPerBatch: number
): { batches: RenderedPageImage[][]; forcedBySize: boolean } {
  const batches: RenderedPageImage[][] = [];
  let current: RenderedPageImage[] = [];
  let currentChars = 0;
  let forcedBySize = false;
  const pageLimit = enableBatching ? Math.max(1, pagesPerBatch) : Number.POSITIVE_INFINITY;

  for (const page of pages) {
    const pageChars = page.base64.length;
    const hitPageLimit = current.length >= pageLimit;
    const hitSizeLimit = currentChars + pageChars > MAX_BATCH_BASE64_CHARS;

    if (current.length > 0 && (hitPageLimit || hitSizeLimit)) {
      if (!enableBatching && hitSizeLimit) {
        forcedBySize = true;
      }
      batches.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(page);
    currentChars += pageChars;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return { batches, forcedBySize };
}

export const OcrToDocxTab: React.FC<OcrToDocxTabProps> = ({
  apiKey,
  onOpenApiKeySettings,
  selectedModel,
  useCustomModel,
  customModelName,
  onSelectPresetModel,
  onToggleCustomModel,
  onCustomModelChange,
  flags,
  onFlagsChange,
  styleOptions,
  onStyleOptionsChange,
  basePromptText,
  appendPrompt,
  onAppendPromptChange,
  savedPrompts,
  isSignedIn,
  onSavePromptSnippet,
  onLog,
  onQuotaExceeded,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [showStylePanel, setShowStylePanel] = useState(false);
  const [savingSnippet, setSavingSnippet] = useState(false);
  const [snippetTitle, setSnippetTitle] = useState('');
  const [showSaveBox, setShowSaveBox] = useState(false);
  const [baseOverrideId, setBaseOverrideId] = useState<string>('');
  const [outputs, setOutputs] = useState<OcrOutputDocument[]>([]);
  const [activeOutputId, setActiveOutputId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [enableBatching, setEnableBatching] = useState(false);
  const [pagesPerBatch, setPagesPerBatch] = useState<number>(DEFAULT_PAGES_PER_BATCH);

  const activeModel = useCustomModel ? customModelName.trim() : selectedModel;

  const pdfFiles = useMemo(
    () => queuedFiles.filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')),
    [queuedFiles]
  );

  const imageFiles = useMemo(
    () =>
      queuedFiles.filter(
        (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name)
      ),
    [queuedFiles]
  );

  const fullPromptTemplates = useMemo(
    () => savedPrompts.filter((p) => p.category === 'full'),
    [savedPrompts]
  );

  const appendPromptTemplates = useMemo(
    () => savedPrompts.filter((p) => p.category === 'append' || p.category === 'quick'),
    [savedPrompts]
  );

  const effectiveBasePrompt = useMemo(() => {
    if (baseOverrideId) {
      const found = fullPromptTemplates.find((p) => p.id === baseOverrideId);
      if (found) return found.content;
    }
    return basePromptText;
  }, [baseOverrideId, fullPromptTemplates, basePromptText]);

  const composedPrompt = useMemo(
    () => buildComposedPrompt(flags, appendPrompt, effectiveBasePrompt),
    [flags, appendPrompt, effectiveBasePrompt]
  );

  const activeOutput = useMemo(
    () => outputs.find((o) => o.id === activeOutputId) || outputs[0] || null,
    [outputs, activeOutputId]
  );

  const addFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => {
      const lower = f.name.toLowerCase();
      return (
        f.type === 'application/pdf' ||
        f.type.startsWith('image/') ||
        /\.(pdf|png|jpe?g|webp)$/.test(lower)
      );
    });
    if (incoming.length === 0) {
      onLog('warn', 'No supported PDF or image files found (PDF, PNG, JPG, WebP).');
      return;
    }
    setQueuedFiles((prev) => [...prev, ...incoming]);
    onLog(
      'info',
      `Queued ${incoming.length} file(s): ${incoming.map((f) => f.name).join(', ')}`
    );
  };

  const removeFileAt = (index: number) => {
    setQueuedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const runBatchOcr = async () => {
    if (queuedFiles.length === 0) {
      onLog('warn', 'No files queued. Select at least one PDF or image.');
      return;
    }
    if (!apiKey.trim()) {
      onLog('error', 'Missing Gemini API key. Please enter your API key in Settings.');
      onOpenApiKeySettings();
      return;
    }
    if (!activeModel) {
      onLog('error', 'No model selected. Pick a model or enter a custom model ID.');
      return;
    }

    setIsRunning(true);
    const prefix = styleOptions.filenamePrefix.trim();

    interface JobSpec {
      id: string;
      sourceLabel: string;
      outputFilename: string;
      sourceType: 'pdf' | 'images';
      files: File[];
    }

    const jobs: JobSpec[] = [];
    pdfFiles.forEach((pdf, idx) => {
      jobs.push({
        id: `pdf_${Date.now()}_${idx}`,
        sourceLabel: pdf.name,
        outputFilename: `${prefix}${stripExt(pdf.name)}.docx`,
        sourceType: 'pdf',
        files: [pdf],
      });
    });

    if (imageFiles.length > 0) {
      const baseName =
        imageFiles.length === 1 ? stripExt(imageFiles[0].name) : '圖片題目彙整';
      jobs.push({
        id: `img_${Date.now()}`,
        sourceLabel:
          imageFiles.length === 1
            ? imageFiles[0].name
            : `${imageFiles.length} 張圖片彙整`,
        outputFilename: `${prefix}${baseName}.docx`,
        sourceType: 'images',
        files: imageFiles,
      });
    }

    const initialOutputs: OcrOutputDocument[] = jobs.map((j) => ({
      id: j.id,
      sourceLabel: j.sourceLabel,
      outputFilename: j.outputFilename,
      sourceType: j.sourceType,
      pageCount: 0,
      text: '',
      figures: [],
      docxBlob: null,
      status: 'pending',
    }));

    setOutputs(initialOutputs);
    setActiveOutputId(initialOutputs[0]?.id ?? null);
    onLog(
      'progress',
      `Starting OCR queue: ${jobs.length} document(s) | model=${activeModel}`
    );

    for (let jobIdx = 0; jobIdx < jobs.length; jobIdx++) {
      const job = jobs[jobIdx];
      const tag = `[${jobIdx + 1}/${jobs.length}]`;
      setOutputs((prev) =>
        prev.map((o) => (o.id === job.id ? { ...o, status: 'processing' } : o))
      );

      try {
        let renderedPages: RenderedPageImage[] = [];
        if (job.sourceType === 'pdf') {
          onLog('progress', `${tag} Rendering PDF pages: ${job.sourceLabel}...`);
          renderedPages = await renderPdfToPageImages(
            job.files[0],
            1.8,
            (curr, total) => {
              onLog(
                'progress',
                `${tag} Rendered page ${curr}/${total} of ${job.sourceLabel}`
              );
            }
          );
        } else {
          onLog(
            'progress',
            `${tag} Loading ${job.files.length} image(s)...`
          );
          for (let i = 0; i < job.files.length; i++) {
            const pageImg = await readImageFileAsPage(job.files[i], i);
            renderedPages.push(pageImg);
          }
        }

        const textChunks: string[] = [];
        const allCroppedFigures: CroppedFigureAsset[] = [];
        let figureGlobalCounter = 1;

        const { batches, forcedBySize } = buildOcrBatches(
          renderedPages,
          enableBatching,
          pagesPerBatch
        );
        if (forcedBySize) {
          onLog(
            'warn',
            `${tag} Payload size near 20MB API limit; auto-split into ${batches.length} batches.`
          );
        }
        const batchCount = batches.length;
        for (let b = 0; b < batchCount; b++) {
          const slice = batches[b];
          onLog(
            'progress',
            batchCount > 1
              ? `${tag} Requesting ${activeModel} (batch ${b + 1}/${batchCount}, ${slice.length} page(s))...`
              : `${tag} Requesting ${activeModel} (${slice.length} page(s))...`
          );

          const response = await analyzeOcrPages(
            {
              model: activeModel,
              prompt: composedPrompt,
              extractFigures: flags.extractFigures,
              pages: slice.map((p) => ({
                pageIndex: p.pageIndex,
                mimeType: p.mimeType,
                data: p.base64,
              })),
            },
            apiKey
          );

          let batchText = response.text;

          if (flags.extractFigures && response.figures.length > 0) {
            onLog(
              'progress',
              job.sourceType === 'pdf'
                ? `${tag} Re-rendering ${response.figures.length} figure(s) from PDF at 300 DPI...`
                : `${tag} Cropping ${response.figures.length} figure(s) from full-res image(s)...`
            );
            const pageMap = new Map<number, RenderedPageImage>();
            renderedPages.forEach((p) => pageMap.set(p.pageIndex, p));

            // For PDFs, re-render each figure directly from the vector PDF at ~300 DPI lossless PNG;
            // for uploaded images, crop directly from the original un-downscaled File.
            const hiResPdfCrops =
              job.sourceType === 'pdf'
                ? await cropFiguresFromPdfHighRes(job.files[0], response.figures)
                : null;

            for (let fIdx = 0; fIdx < response.figures.length; fIdx++) {
              const fig = response.figures[fIdx];
              const targetPage =
                pageMap.get(fig.pageIndex) || slice[fig.pageIndex] || slice[0];
              if (!targetPage) continue;

              const originalImageFile =
                job.sourceType === 'images' ? job.files[targetPage.pageIndex] : undefined;

              const cropped =
                hiResPdfCrops?.[fIdx] ??
                (await cropFigureFromPage(originalImageFile ?? targetPage.dataUrl, fig));
              if (!cropped) continue;

              const uniqueId = `fig_${figureGlobalCounter++}`;
              const escapedOld = fig.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              batchText = batchText.replace(
                new RegExp(`\\[\\[FIG:${escapedOld}\\]\\]`, 'g'),
                `[[FIG:${uniqueId}]]`
              );

              allCroppedFigures.push({
                ...fig,
                id: uniqueId,
                dataUrl: cropped.dataUrl,
                width: cropped.width,
                height: cropped.height,
                displayWidth: cropped.displayWidth,
                displayHeight: cropped.displayHeight,
                included: true,
              });
            }
          }

          textChunks.push(batchText);
        }

        const mergedText = textChunks.join('\n\n').trim();

        onLog('progress', `${tag} Building ${job.outputFilename}...`);
        const docxBlob = await generateMathDocxBlob(
          mergedText,
          allCroppedFigures,
          styleOptions
        );

        setOutputs((prev) =>
          prev.map((o) =>
            o.id === job.id
              ? {
                  ...o,
                  pageCount: renderedPages.length,
                  text: mergedText,
                  figures: allCroppedFigures,
                  docxBlob,
                  status: 'done',
                }
              : o
          )
        );

        onLog(
          'success',
          `${tag} Completed ${job.outputFilename} (${renderedPages.length} page(s), ${allCroppedFigures.length} figure(s))`
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (
          err instanceof OcrApiError &&
          (err.code === 'QUOTA_EXCEEDED' || err.code === 'MODEL_NOT_FOUND')
        ) {
          onQuotaExceeded(activeModel, message);
          onLog('error', `${tag} [${err.code}] ${message}`);
          setOutputs((prev) =>
            prev.map((o) =>
              o.id === job.id
                ? { ...o, status: 'error', errorMessage: message }
                : o
            )
          );
          break;
        }
        onLog('error', `${tag} Failed ${job.sourceLabel}: ${message}`);
        setOutputs((prev) =>
          prev.map((o) =>
            o.id === job.id
              ? { ...o, status: 'error', errorMessage: message }
              : o
          )
        );
      }
    }

    setIsRunning(false);
  };

  const rebuildAndDownloadDocx = async (docItem: OcrOutputDocument) => {
    try {
      let generatedBlob: Blob | null = null;
      const result = await saveBlobWithPicker(
        async () => {
          onLog('progress', `Generating ${docItem.outputFilename}...`);
          generatedBlob = await generateMathDocxBlob(
            docItem.text,
            docItem.figures,
            styleOptions
          );
          return generatedBlob;
        },
        docItem.outputFilename,
        'docx'
      );

      if (result.outcome === 'cancelled') {
        onLog('info', 'Save cancelled.');
        return;
      }
      if (generatedBlob) {
        const finalBlob = generatedBlob;
        setOutputs((prev) =>
          prev.map((o) => (o.id === docItem.id ? { ...o, docxBlob: finalBlob } : o))
        );
      }
      onLog('success', `Saved ${result.savedName}`);
    } catch (err) {
      onLog('error', `Failed to generate DOCX: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const downloadAllAsZip = async () => {
    const completed = outputs.filter((o) => o.status === 'done');
    if (completed.length === 0) return;

    try {
      const defaultZipName = `JH_OCR_批次輸出_${new Date().toISOString().slice(0, 10)}.zip`;
      const result = await saveBlobWithPicker(
        async () => {
          onLog('progress', `Packaging ${completed.length} DOCX file(s) into ZIP...`);
          const zip = new JSZip();
          const usedNames = new Set<string>();
          for (const item of completed) {
            const blob = await generateMathDocxBlob(
              item.text,
              item.figures,
              styleOptions
            );
            let finalName = item.outputFilename;
            let dup = 2;
            while (usedNames.has(finalName)) {
              finalName = item.outputFilename.replace(/\.docx$/i, `_${dup++}.docx`);
            }
            usedNames.add(finalName);
            zip.file(finalName, blob);
          }
          return zip.generateAsync({ type: 'blob' });
        },
        defaultZipName,
        'zip'
      );

      if (result.outcome === 'cancelled') {
        onLog('info', 'ZIP save cancelled.');
        return;
      }
      onLog('success', `Saved ${result.savedName} (${completed.length} file(s))`);
    } catch (err) {
      onLog('error', `ZIP export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const toggleFigureIncluded = (docId: string, figId: string) => {
    setOutputs((prev) =>
      prev.map((o) => {
        if (o.id !== docId) return o;
        return {
          ...o,
          figures: o.figures.map((f) =>
            f.id === figId ? { ...f, included: !f.included } : f
          ),
        };
      })
    );
  };

  const updateOutputText = (docId: string, nextText: string) => {
    setOutputs((prev) =>
      prev.map((o) => (o.id === docId ? { ...o, text: nextText } : o))
    );
  };

  const handleCopyText = async (docItem: OcrOutputDocument) => {
    await navigator.clipboard.writeText(docItem.text);
    setCopiedId(docItem.id);
    onLog('info', `Copied text from ${docItem.sourceLabel} to clipboard.`);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleSaveSnippet = async () => {
    if (!snippetTitle.trim() || !appendPrompt.trim()) return;
    setSavingSnippet(true);
    try {
      await onSavePromptSnippet(snippetTitle.trim(), appendPrompt.trim());
      setSnippetTitle('');
      setShowSaveBox(false);
    } finally {
      setSavingSnippet(false);
    }
  };

  const completedCount = outputs.filter((o) => o.status === 'done').length;
  const finishedCount = outputs.filter((o) => o.status === 'done' || o.status === 'error').length;
  const errorCount = outputs.filter((o) => o.status === 'error').length;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left Column: Upload, Model Dropdown, Prompt Flags & Controls */}
      <div className="xl:col-span-5 space-y-5">
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                選取考卷檔案
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                每份 PDF 獨立輸出，圖片合併輸出
              </p>
            </div>
            {queuedFiles.length > 0 && (
              <button
                type="button"
                onClick={() => setQueuedFiles([])}
                className="text-xs text-slate-400 hover:text-rose-400 transition-colors whitespace-nowrap shrink-0"
              >
                清空清單
              </button>
            )}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files.length > 0) {
                addFiles(e.dataTransfer.files);
              }
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-lg border border-dashed p-6 text-center transition-colors ${
              isDragging
                ? 'border-sky-400 bg-sky-500/10'
                : 'border-[#2A3950] bg-[#0B0F17] hover:border-slate-500'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,image/png,image/jpeg,image/webp"
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <Upload className="w-7 h-7 text-sky-400 mx-auto mb-2.5" />
            <div className="text-sm font-medium text-slate-200">
              點擊選擇或拖曳檔案至此
            </div>
            <div className="text-xs text-slate-400 mt-1">
              支援 PDF、PNG、JPG、WebP
            </div>
          </div>

          {queuedFiles.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                <span>
                  待處理檔案：{pdfFiles.length} 份 PDF · {imageFiles.length} 張圖片
                </span>
                <span>
                  預計產出 {pdfFiles.length + (imageFiles.length > 0 ? 1 : 0)} 份 .docx
                </span>
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-[#1F2A3C] border border-[#1F2A3C] rounded-lg bg-[#0D131F]">
                {queuedFiles.map((file, idx) => {
                  const isPdf =
                    file.type === 'application/pdf' ||
                    file.name.toLowerCase().endsWith('.pdf');
                  return (
                    <div
                      key={`${file.name}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isPdf ? (
                          <FileText className="w-4 h-4 text-rose-400 shrink-0" />
                        ) : (
                          <FileImage className="w-4 h-4 text-sky-400 shrink-0" />
                        )}
                        <span className="text-slate-200 truncate">{file.name}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 text-slate-400 tabular-nums">
                        <span>{isPdf ? '獨立 .docx' : '併入圖片檔'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(file.size)}</span>
                        <button
                          type="button"
                          onClick={() => removeFileAt(idx)}
                          aria-label={`移除 ${file.name}`}
                          className="text-slate-500 hover:text-rose-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-5">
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

          <div className="border-t border-[#1F2A3C] pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-slate-200">
                功能選項
              </h3>
              {fullPromptTemplates.length > 0 && (
                <select
                  value={baseOverrideId}
                  onChange={(e) => setBaseOverrideId(e.target.value)}
                  className="text-xs bg-[#0B0F17] border border-[#243248] rounded-md px-2 py-1 text-slate-300 focus:outline-none focus:border-sky-400"
                >
                  <option value="">基底：預設精準數學 OCR</option>
                  {fullPromptTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      基底：{t.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-3 p-3 rounded-lg border border-sky-500/35 bg-sky-500/[0.06] cursor-pointer hover:border-sky-400/60 transition-colors">
                <input
                  type="checkbox"
                  checked={flags.extractFigures}
                  onChange={(e) =>
                    onFlagsChange({ ...flags, extractFigures: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0B0F17] accent-sky-400"
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-sky-200 flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                    輸出輔助圖片
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                    自動裁切並嵌入題目附圖；未勾選則以缺圖標記替代。
                  </p>
                </div>
              </label>

              {(
                [
                  { key: 'markedOnly', meta: SUPPORT_PROMPTS.markedOnly },
                  { key: 'generateSolutions', meta: SUPPORT_PROMPTS.generateSolutions },
                  { key: 'mergeQA', meta: SUPPORT_PROMPTS.mergeQA },
                  { key: 'ignoreHandwriting', meta: SUPPORT_PROMPTS.ignoreHandwriting },
                ] as const
              ).map(({ key, meta }) => (
                <label
                  key={key}
                  className="flex items-start gap-3 p-3 rounded-lg border border-[#1F2A3C] bg-[#0D131F] cursor-pointer hover:border-slate-600 transition-colors"
                >
                  <input
                    type="checkbox"
                    checked={flags[key]}
                    onChange={(e) =>
                      onFlagsChange({ ...flags, [key]: e.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0B0F17] accent-sky-400"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-200">
                      {meta.label}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                      {meta.shortDesc}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="border-t border-[#1F2A3C] pt-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-sm font-medium text-slate-200">
                自訂補充 Prompt
              </label>
              <div className="flex items-center gap-2">
                {appendPromptTemplates.length > 0 && (
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const picked = appendPromptTemplates.find(
                        (p) => p.id === e.target.value
                      );
                      if (picked) {
                        onAppendPromptChange(
                          appendPrompt.trim()
                            ? `${appendPrompt.trim()}\n${picked.content}`
                            : picked.content
                        );
                        onLog('info', `Inserted custom prompt: "${picked.title}"`);
                      }
                      e.target.value = '';
                    }}
                    className="text-xs bg-[#0B0F17] border border-[#243248] rounded-md px-2 py-1 text-slate-300 focus:outline-none focus:border-sky-400"
                  >
                    <option value="">＋ 從 Prompt 庫插入</option>
                    {appendPromptTemplates.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                )}
                {appendPrompt.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSaveBox((s) => !s)}
                    className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    儲存此段
                  </button>
                )}
              </div>
            </div>

            <textarea
              rows={3}
              value={appendPrompt}
              onChange={(e) => onAppendPromptChange(e.target.value)}
              maxLength={2000}
              className="w-full px-3.5 py-2.5 text-sm bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-100 focus:outline-none focus:border-sky-400 resize-y"
            />

            {showSaveBox && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={snippetTitle}
                  onChange={(e) => setSnippetTitle(e.target.value)}
                  maxLength={100}
                  placeholder={
                    isSignedIn
                      ? '輸入名稱並儲存至雲端'
                      : '輸入名稱並儲存至本機'
                  }
                  className="flex-1 px-3 py-1.5 text-xs bg-[#0B0F17] border border-[#2A3950] rounded-lg text-slate-100 focus:outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  disabled={savingSnippet || !snippetTitle.trim()}
                  onClick={handleSaveSnippet}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 whitespace-nowrap"
                >
                  {savingSnippet ? '儲存中...' : '確認儲存'}
                </button>
              </div>
            )}

            <div className="flex items-center justify-between pt-1 text-xs">
              <button
                type="button"
                onClick={() => setShowPromptPreview((v) => !v)}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 transition-colors"
              >
                {showPromptPreview ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                檢視 Prompt · {composedPrompt.length} 字
              </button>

              <button
                type="button"
                onClick={() => setShowStylePanel((v) => !v)}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 transition-colors"
              >
                格式設定 · {styleOptions.fontSizePt}pt
                {showStylePanel ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {showPromptPreview && (
              <pre className="p-3 rounded-lg bg-[#0B0F17] border border-[#1F2A3C] text-[11px] font-mono text-slate-300 whitespace-pre-wrap max-h-56 overflow-y-auto leading-relaxed">
                {composedPrompt}
              </pre>
            )}

            {showStylePanel && (
              <div className="p-3.5 rounded-lg bg-[#0D131F] border border-[#1F2A3C] space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-400 block">字體大小 (pt)</span>
                    <input
                      type="number"
                      min={6}
                      max={36}
                      value={styleOptions.fontSizePt}
                      onChange={(e) =>
                        onStyleOptionsChange({
                          ...styleOptions,
                          fontSizePt: Math.max(6, Math.min(36, Number(e.target.value) || 12)),
                        })
                      }
                      className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-[#243248] rounded text-slate-100 font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400 block">字體顏色</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={styleOptions.fontColor}
                        onChange={(e) =>
                          onStyleOptionsChange({
                            ...styleOptions,
                            fontColor: e.target.value.toUpperCase(),
                          })
                        }
                        className="h-8 w-8 rounded bg-transparent border border-[#243248] cursor-pointer"
                      />
                      <span className="font-mono text-slate-300">{styleOptions.fontColor}</span>
                    </div>
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400 block">檔名前綴</span>
                    <input
                      type="text"
                      maxLength={50}
                      placeholder="例如 OCR_"
                      value={styleOptions.filenamePrefix}
                      onChange={(e) =>
                        onStyleOptionsChange({
                          ...styleOptions,
                          filenamePrefix: e.target.value,
                        })
                      }
                      className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-[#243248] rounded text-slate-100 placeholder:text-slate-500 font-mono"
                    />
                  </label>
                </div>

                <div className="flex items-center gap-5 flex-wrap pt-1 border-t border-[#1A2434]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={styleOptions.italicMath}
                      onChange={(e) =>
                        onStyleOptionsChange({
                          ...styleOptions,
                          italicMath: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-sky-400"
                    />
                    <span className="text-slate-200">數學斜體規則</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={styleOptions.convertScripts}
                      onChange={(e) =>
                        onStyleOptionsChange({
                          ...styleOptions,
                          convertScripts: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-sky-400"
                    />
                    <span className="text-slate-200">
                      自動轉換上下標
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-[#1F2A3C] flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 text-xs text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enableBatching}
                  onChange={(e) => setEnableBatching(e.target.checked)}
                  className="h-4 w-4 accent-sky-400"
                />
                <span>分批次</span>
              </label>
              {enableBatching && (
                <label className="inline-flex items-center gap-1.5 text-slate-400">
                  <span>每批</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={pagesPerBatch}
                    onChange={(e) =>
                      setPagesPerBatch(
                        Math.max(1, Math.min(50, Math.floor(Number(e.target.value) || 1)))
                      )
                    }
                    className="w-14 px-2 py-1 bg-[#0B0F17] border border-[#243248] rounded text-slate-100 font-mono tabular-nums text-center focus:outline-none focus:border-sky-400"
                  />
                  <span>頁</span>
                </label>
              )}
            </div>

            <button
              type="button"
              disabled={isRunning || queuedFiles.length === 0}
              onClick={runBatchOcr}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              {isRunning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  辨識轉換中 ({finishedCount}/{outputs.length})...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  開始 OCR 並產出 Word
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* Right Column: Generated Outputs, Editable Preview & Cropped Figures */}
      <div className="xl:col-span-7 space-y-5">
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 min-h-[580px] flex flex-col">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#1F2A3C] flex-wrap">
            <div className="flex items-center gap-3 flex-wrap">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  轉換結果
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  可於下方編輯文字與勾選附圖後下載
                </p>
              </div>
              {outputs.length > 0 && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono tabular-nums border ${
                    isRunning
                      ? 'bg-sky-500/15 border-sky-400/40 text-sky-200'
                      : errorCount > 0
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                      : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                  }`}
                >
                  {isRunning && <Loader2 className="w-3 h-3 animate-spin" />}
                  {isRunning
                    ? `處理進度 ${finishedCount}/${outputs.length}`
                    : `已完成 ${completedCount}/${outputs.length}`}
                </span>
              )}
            </div>

            {completedCount > 1 && (
              <button
                type="button"
                onClick={downloadAllAsZip}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0"
              >
                <Archive className="w-3.5 h-3.5" />
                打包下載全部 ({completedCount} 份 .zip)
              </button>
            )}
          </div>

          {outputs.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-20 px-6">
              <FileText className="w-10 h-10 text-slate-600 mb-3" />
              <div className="text-sm font-medium text-slate-300">
                尚無轉換結果
              </div>
              <p className="text-xs text-slate-500 mt-1.5 max-w-md leading-relaxed">
                請從左側上傳考卷檔案並開始轉換。
              </p>
            </div>
          ) : (
            <div className="flex-1 flex flex-col pt-4 space-y-4">
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {outputs.map((item) => {
                  const isActive = activeOutput?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveOutputId(item.id)}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'bg-sky-500/15 border-sky-400/70 text-sky-200'
                          : 'bg-[#0D131F] border-[#1F2A3C] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {item.status === 'processing' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                      )}
                      {item.status === 'done' && (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      <span className="max-w-[180px] truncate">{item.outputFilename}</span>
                    </button>
                  );
                })}
              </div>

              {activeOutput && (
                <div className="flex-1 flex flex-col space-y-4">
                  <div className="flex items-center justify-between gap-3 flex-wrap text-xs bg-[#0D131F] border border-[#1F2A3C] rounded-lg px-3.5 py-2.5">
                    <div className="text-slate-400 tabular-nums">
                      來源：<span className="text-slate-200">{activeOutput.sourceLabel}</span>
                      {activeOutput.pageCount > 0 && (
                        <>
                          <span className="mx-2" aria-hidden="true">·</span>
                          <span>{activeOutput.pageCount} 頁</span>
                        </>
                      )}
                      {activeOutput.figures.length > 0 && (
                        <>
                          <span className="mx-2" aria-hidden="true">·</span>
                          <span>
                            附圖 {activeOutput.figures.filter((f) => f.included).length}/
                            {activeOutput.figures.length} 張
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {activeOutput.status === 'done' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCopyText(activeOutput)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161F30] border border-[#243248] text-slate-200 hover:bg-[#1E2A40] transition-colors whitespace-nowrap"
                          >
                            {copiedId === activeOutput.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                已複製
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                複製純文字
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => rebuildAndDownloadDocx(activeOutput)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            下載 .docx
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {activeOutput.status === 'error' ? (
                    <div className="p-4 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200 leading-relaxed">
                      轉換失敗：{activeOutput.errorMessage}
                    </div>
                  ) : activeOutput.status === 'processing' || activeOutput.status === 'pending' ? (
                    <div className="flex-1 flex flex-col items-center justify-center py-16 text-slate-400 gap-3">
                      <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
                      <span className="text-sm">
                        {activeOutput.status === 'processing'
                          ? `正在辨識 ${activeOutput.sourceLabel} 並擷取附圖...`
                          : '排隊等待處理中...'}
                      </span>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-1.5 flex-1 flex flex-col">
                        <div className="flex items-center justify-between text-xs text-slate-400">
                          <span>辨識結果文字</span>
                          <span className="font-mono tabular-nums">
                            {activeOutput.text.length} 字元
                          </span>
                        </div>
                        <textarea
                          value={activeOutput.text}
                          onChange={(e) =>
                            updateOutputText(activeOutput.id, e.target.value)
                          }
                          rows={14}
                          className="w-full flex-1 min-h-[280px] p-4 rounded-lg bg-[#0B0F17] border border-[#1F2A3C] text-sm font-mono text-slate-200 leading-relaxed focus:outline-none focus:border-sky-400 resize-y"
                        />
                      </div>

                      {activeOutput.figures.length > 0 && (
                        <div className="border-t border-[#1F2A3C] pt-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <h3 className="text-sm font-medium text-slate-200">
                              擷取的輔助圖片
                            </h3>
                            <button
                              type="button"
                              onClick={() => rebuildAndDownloadDocx(activeOutput)}
                              className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 transition-colors"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              套用勾選並下載 Word
                            </button>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            {activeOutput.figures.map((fig) => (
                              <div
                                key={fig.id}
                                className={`rounded-lg border p-2.5 space-y-2 transition-colors ${
                                  fig.included
                                    ? 'bg-[#0D131F] border-[#243248]'
                                    : 'bg-[#0B0F17] border-[#1A2232] opacity-55'
                                }`}
                              >
                                <div className="bg-white rounded p-1.5 flex items-center justify-center h-28 overflow-hidden">
                                  <img
                                    src={fig.dataUrl}
                                    alt={fig.label || fig.id}
                                    className="max-h-full max-w-full object-contain"
                                  />
                                </div>
                                <label className="flex items-start gap-2 cursor-pointer text-xs">
                                  <input
                                    type="checkbox"
                                    checked={fig.included}
                                    onChange={() =>
                                      toggleFigureIncluded(activeOutput.id, fig.id)
                                    }
                                    className="mt-0.5 accent-sky-400"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-mono text-[11px] text-sky-300">
                                      [[FIG:{fig.id}]] · 第 {fig.pageIndex + 1} 頁
                                    </div>
                                    <div className="text-slate-300 truncate" title={fig.label}>
                                      {fig.label || '輔助圖形'}
                                    </div>
                                  </div>
                                </label>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
