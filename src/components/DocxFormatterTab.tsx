import React, { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { saveBlobWithPicker } from '../utils/fileDownload';
import {
  Archive,
  Check,
  FileText,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { LogLevel } from '../types';
import {
  DocxFormatConfig,
  FindReplaceRule,
  reformatExistingDocx,
  TriStateToggle,
} from '../utils/docxFormatter';
import { parseScriptsOutsideDollar, segmentMathText } from '../utils/mathTypography';

interface DocxFormatterTabProps {
  onLog: (level: LogLevel, message: string) => void;
}

interface FormattedDocxEntry {
  id: string;
  file: File;
  outputFilename: string;
  status: 'ready' | 'processing' | 'done' | 'error';
  blob: Blob | null;
  runsProcessed: number;
  replacementsCount: number;
  scriptsConvertedCount: number;
  error?: string;
}

const FONT_PRESETS = [
  { value: '', label: '不變更字型' },
  { value: '標楷體', label: '標楷體' },
  { value: 'Times New Roman', label: 'Times New Roman' },
  { value: '微軟正黑體', label: '微軟正黑體' },
  { value: 'Cambria Math', label: 'Cambria Math' },
  { value: 'Arial', label: 'Arial' },
  { value: '新細明體', label: '新細明體' },
];

function createEmptyRule(): FindReplaceRule {
  return {
    id: `fr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    findText: '',
    replaceText: '',
    keepOriginalText: true,
    caseSensitive: true,
    useRegex: false,
    fontFamily: '',
    fontSizePt: null,
    fontColor: '',
    bold: 'keep',
    italic: 'keep',
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const DocxFormatterTab: React.FC<DocxFormatterTabProps> = ({ onLog }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [entries, setEntries] = useState<FormattedDocxEntry[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);

  const [sampleText, setSampleText] = useState(
    '1. 若 △ABC 滿足 a^2 + b^{n+1} = c^2，且 sin(α) + log_{10}(x_1) ≥ $\\frac{a^2}{b_1}$。【簡答】x ≥ 10'
  );

  const [config, setConfig] = useState<DocxFormatConfig>({
    applyFonts: true,
    applyFontSize: true,
    fontSizePt: 12,
    applyFontColor: false,
    fontColor: '#FF0000',
    applyItalicMath: true,
    convertScripts: true,
    findReplaceRules: [],
  });

  // Live preview simulating exact font, math-italic, outside-$...$ script, and Search & Replace rules
  const previewSpans = useMemo(() => {
    interface CharCell {
      ch: string;
      isCJK: boolean;
      italic: boolean;
      script: 'baseline' | 'superscript' | 'subscript';
      fontFamily?: string;
      fontSizePt?: number;
      fontColor?: string;
      bold?: boolean;
      italicOverride?: boolean;
    }

    let cells: CharCell[] = [];
    if (config.convertScripts) {
      const chunks = parseScriptsOutsideDollar(sampleText);
      for (const chunk of chunks) {
        const segs = segmentMathText(chunk.text, { convertScripts: false });
        for (const seg of segs) {
          for (const ch of seg.text) {
            cells.push({
              ch,
              isCJK: seg.isCJK,
              italic: config.applyItalicMath ? seg.italic : false,
              script: chunk.script,
            });
          }
        }
      }
    } else {
      const segs = segmentMathText(sampleText, { convertScripts: false });
      for (const seg of segs) {
        for (const ch of seg.text) {
          cells.push({
            ch,
            isCJK: seg.isCJK,
            italic: config.applyItalicMath ? seg.italic : false,
            script: 'baseline',
          });
        }
      }
    }

    for (const rule of config.findReplaceRules) {
      if (!rule.enabled || !rule.findText) continue;
      let regex: RegExp;
      try {
        regex = new RegExp(
          rule.useRegex ? rule.findText : escapeRegExp(rule.findText),
          rule.caseSensitive ? 'g' : 'gi'
        );
      } catch {
        continue;
      }

      const full = cells.map((c) => c.ch).join('');
      const matches: Array<{ start: number; end: number; replacement: string }> = [];
      let m: RegExpExecArray | null;
      while ((m = regex.exec(full)) !== null) {
        if (m[0].length === 0) {
          regex.lastIndex++;
          continue;
        }
        const replacement = rule.keepOriginalText
          ? m[0]
          : rule.useRegex
          ? m[0].replace(new RegExp(rule.findText, rule.caseSensitive ? '' : 'i'), rule.replaceText)
          : rule.replaceText;
        matches.push({ start: m.index, end: m.index + m[0].length, replacement });
      }
      if (matches.length === 0) continue;

      const next: CharCell[] = [];
      let cursor = 0;
      for (const mt of matches) {
        while (cursor < mt.start) {
          next.push(cells[cursor++]);
        }
        const base = cells[mt.start] || cells[0];
        for (let i = 0; i < mt.replacement.length; i++) {
          const src = cells[Math.min(mt.start + i, mt.end - 1)] || base;
          next.push({
            ...src,
            ch: mt.replacement[i],
            fontFamily: rule.fontFamily.trim() || src.fontFamily,
            fontSizePt: rule.fontSizePt ?? src.fontSizePt,
            fontColor: rule.fontColor || src.fontColor,
            bold: rule.bold === 'on' ? true : rule.bold === 'off' ? false : src.bold,
            italicOverride:
              rule.italic === 'on'
                ? true
                : rule.italic === 'off'
                ? false
                : src.italicOverride,
          });
        }
        cursor = mt.end;
      }
      while (cursor < cells.length) {
        next.push(cells[cursor++]);
      }
      cells = next;
    }

    return cells;
  }, [sampleText, config]);

  const addDocxFiles = (files: FileList | File[]) => {
    const valid = Array.from(files).filter((f) =>
      f.name.toLowerCase().endsWith('.docx')
    );
    if (valid.length === 0) {
      onLog('warn', 'Please select .docx Word files.');
      return;
    }
    const next: FormattedDocxEntry[] = valid.map((file, i) => ({
      id: `dx_${Date.now()}_${i}`,
      file,
      outputFilename: `${file.name.replace(/\.docx$/i, '')}_格式轉換.docx`,
      status: 'ready',
      blob: null,
      runsProcessed: 0,
      replacementsCount: 0,
      scriptsConvertedCount: 0,
    }));
    setEntries((prev) => [...prev, ...next]);
    onLog('info', `Added ${valid.length} DOCX file(s) to formatter queue.`);
  };

  const addPresetRule = (preset: 'symbols' | 'answerTag') => {
    if (preset === 'symbols') {
      setConfig((prev) => ({
        ...prev,
        findReplaceRules: [
          ...prev.findReplaceRules,
          {
            ...createEmptyRule(),
            findText: '[△∠⊥∥∴∵≥≤≠⇒]',
            useRegex: true,
            keepOriginalText: true,
            fontFamily: 'Cambria Math',
            italic: 'off',
          },
        ],
      }));
    } else {
      setConfig((prev) => ({
        ...prev,
        findReplaceRules: [
          ...prev.findReplaceRules,
          {
            ...createEmptyRule(),
            findText: '【簡答】|【詳解】',
            useRegex: true,
            keepOriginalText: true,
            fontFamily: '標楷體',
            fontColor: '#1D4ED8',
            bold: 'on',
            italic: 'off',
          },
        ],
      }));
    }
  };

  const updateRule = (id: string, patch: Partial<FindReplaceRule>) => {
    setConfig((prev) => ({
      ...prev,
      findReplaceRules: prev.findReplaceRules.map((r) =>
        r.id === id ? { ...r, ...patch } : r
      ),
    }));
  };

  const removeRule = (id: string) => {
    setConfig((prev) => ({
      ...prev,
      findReplaceRules: prev.findReplaceRules.filter((r) => r.id !== id),
    }));
  };

  const runConversion = async () => {
    if (entries.length === 0) return;
    setIsProcessing(true);
    onLog('progress', `Starting DOCX batch format: ${entries.length} file(s)...`);

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const tag = `[${i + 1}/${entries.length}]`;
      setEntries((prev) =>
        prev.map((e) => (e.id === entry.id ? { ...e, status: 'processing' } : e))
      );

      try {
        onLog('progress', `${tag} Formatting ${entry.file.name}...`);
        const result = await reformatExistingDocx(entry.file, config);
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entry.id
              ? {
                  ...e,
                  status: 'done',
                  blob: result.blob,
                  runsProcessed: result.runsProcessed,
                  replacementsCount: result.replacementsCount,
                  scriptsConvertedCount: result.scriptsConvertedCount,
                }
              : e
          )
        );
        onLog(
          'success',
          `${tag} Completed ${entry.outputFilename} (runs=${result.runsProcessed}, scripts=${result.scriptsConvertedCount}, replacements=${result.replacementsCount})`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entry.id ? { ...e, status: 'error', error: msg } : e
          )
        );
        onLog('error', `${tag} Failed ${entry.file.name}: ${msg}`);
      }
    }

    setIsProcessing(false);
  };

  const downloadAllZip = async () => {
    const done = entries.filter((e) => e.status === 'done' && e.blob);
    if (done.length === 0) return;
    try {
      const defaultZipName = `Word格式轉換_${new Date().toISOString().slice(0, 10)}.zip`;
      const result = await saveBlobWithPicker(
        async () => {
          const zip = new JSZip();
          const used = new Set<string>();
          for (const item of done) {
            if (!item.blob) continue;
            let name = item.outputFilename;
            let dup = 2;
            while (used.has(name)) {
              name = item.outputFilename.replace(/\.docx$/i, `_${dup++}.docx`);
            }
            used.add(name);
            zip.file(name, item.blob);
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
      onLog('success', `Saved ${result.savedName} (${done.length} file(s))`);
    } catch (err) {
      onLog('error', `ZIP export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const doneCount = entries.filter((e) => e.status === 'done').length;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Base Format Rules + Superscript/Subscript + Advanced Search & Replace */}
      <div className="xl:col-span-6 space-y-5">
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Word (.docx) 字型與上下標轉換規則
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              保留原檔圖片、表格與方程式，批次調整格式
            </p>
          </div>

          <div className="space-y-2.5">
            <label className="flex items-start gap-3 p-3 rounded-lg border border-sky-500/35 bg-sky-500/[0.06] cursor-pointer">
              <input
                type="checkbox"
                checked={config.applyFonts}
                onChange={(e) =>
                  setConfig({ ...config, applyFonts: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-sky-400"
              />
              <div>
                <div className="text-sm font-medium text-sky-200">
                  套用標楷體與 Times New Roman
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  同步更新內文與樣式表
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 rounded-lg border border-sky-500/35 bg-sky-500/[0.06] cursor-pointer">
              <input
                type="checkbox"
                checked={config.convertScripts}
                onChange={(e) =>
                  setConfig({ ...config, convertScripts: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-sky-400"
              />
              <div>
                <div className="text-sm font-medium text-sky-200">
                  轉換為 Word 原生上下標
                </div>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  將 LaTeX 外的 ^ 與 _ 上下標轉為原生格式，並避開填空底線
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 rounded-lg border border-[#1F2A3C] bg-[#0D131F] cursor-pointer">
              <input
                type="checkbox"
                checked={config.applyItalicMath}
                onChange={(e) =>
                  setConfig({ ...config, applyItalicMath: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-sky-400"
              />
              <div>
                <div className="text-sm font-medium text-slate-200">
                  套用數學斜體
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  大小寫英文與希臘字母斜體，選項 (A)(B) 與數學函數維持正體
                </p>
              </div>
            </label>

            <div className="p-3 rounded-lg border border-[#1F2A3C] bg-[#0D131F] grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.applyFontSize}
                    onChange={(e) =>
                      setConfig({ ...config, applyFontSize: e.target.checked })
                    }
                    className="h-4 w-4 accent-sky-400"
                  />
                  <span>統一字體大小</span>
                </label>
                <div className="flex items-center gap-1 text-xs">
                  <input
                    type="number"
                    min={6}
                    max={36}
                    disabled={!config.applyFontSize}
                    value={config.fontSizePt}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        fontSizePt: Math.max(6, Math.min(36, Number(e.target.value) || 12)),
                      })
                    }
                    className="w-14 px-2 py-1 bg-[#0B0F17] border border-[#243248] rounded font-mono text-slate-100 tabular-nums disabled:opacity-40"
                  />
                  <span className="text-slate-400">pt</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.applyFontColor}
                    onChange={(e) =>
                      setConfig({ ...config, applyFontColor: e.target.checked })
                    }
                    className="h-4 w-4 accent-sky-400"
                  />
                  <span>統一字體顏色</span>
                </label>
                <div className="flex items-center gap-1.5 text-xs">
                  <input
                    type="color"
                    disabled={!config.applyFontColor}
                    value={config.fontColor}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        fontColor: e.target.value.toUpperCase(),
                      })
                    }
                    className="h-7 w-7 rounded bg-transparent border border-[#243248] cursor-pointer disabled:opacity-40"
                  />
                  <span className="font-mono text-slate-300">{config.fontColor}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Advanced Search & Replace with Font / Style Overrides */}
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <Search className="w-4 h-4 text-sky-400" />
                進階搜尋與取代（支援指定字體與樣式）
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                可取代文字內容，或保留原字元並將特定符號／關鍵字批次換成指定字體、顏色、粗斜體
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setConfig((prev) => ({
                  ...prev,
                  findReplaceRules: [...prev.findReplaceRules, createEmptyRule()],
                }))
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              新增規則
            </button>
          </div>

          {/* Quick rule presets */}
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="text-slate-500">常用範例：</span>
            <button
              type="button"
              onClick={() => addPresetRule('symbols')}
              className="px-2.5 py-1 rounded bg-[#0D131F] border border-[#243248] text-slate-300 hover:border-sky-400/60 hover:text-sky-200 transition-colors"
            >
              ＋ 幾何符號改 Cambria Math
            </button>
            <button
              type="button"
              onClick={() => addPresetRule('answerTag')}
              className="px-2.5 py-1 rounded bg-[#0D131F] border border-[#243248] text-slate-300 hover:border-sky-400/60 hover:text-sky-200 transition-colors"
            >
              ＋ 【簡答】【詳解】改粗體藍色
            </button>
          </div>

          {config.findReplaceRules.length === 0 ? (
            <div className="py-6 px-4 text-center text-xs text-slate-500 rounded-lg border border-dashed border-[#1F2A3C] bg-[#0B0F17]">
              尚未新增搜尋取代規則。點擊「新增規則」可將特定字元全部替換或單獨更換為指定字體與顏色。
            </div>
          ) : (
            <div className="space-y-3">
              {config.findReplaceRules.map((rule, idx) => {
                const isCustomFont =
                  rule.fontFamily !== '' &&
                  !FONT_PRESETS.some((p) => p.value === rule.fontFamily);
                return (
                  <div
                    key={rule.id}
                    className={`p-3.5 rounded-lg border space-y-3 text-xs transition-colors ${
                      rule.enabled
                        ? 'bg-[#0D131F] border-[#243248]'
                        : 'bg-[#0B0F17] border-[#1A2232] opacity-60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 font-medium text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) =>
                            updateRule(rule.id, { enabled: e.target.checked })
                          }
                          className="accent-sky-400"
                        />
                        <span>規則 #{idx + 1}</span>
                      </label>
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-1.5 text-slate-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={rule.caseSensitive}
                            onChange={(e) =>
                              updateRule(rule.id, { caseSensitive: e.target.checked })
                            }
                            className="accent-sky-400"
                          />
                          區分大小寫
                        </label>
                        <label className="flex items-center gap-1.5 text-slate-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={rule.useRegex}
                            onChange={(e) =>
                              updateRule(rule.id, { useRegex: e.target.checked })
                            }
                            className="accent-sky-400"
                          />
                          正規表達式
                        </label>
                        <button
                          type="button"
                          onClick={() => removeRule(rule.id)}
                          aria-label="刪除規則"
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="space-y-1">
                        <span className="text-slate-400 block">搜尋字元／字串</span>
                        <input
                          type="text"
                          value={rule.findText}
                          onChange={(e) =>
                            updateRule(rule.id, { findText: e.target.value })
                          }
                          placeholder="例：△ 或 【簡答】"
                          className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-[#243248] rounded font-mono text-slate-100 focus:outline-none focus:border-sky-400"
                        />
                      </label>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">取代為</span>
                          <label className="flex items-center gap-1 text-[11px] text-sky-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={rule.keepOriginalText}
                              onChange={(e) =>
                                updateRule(rule.id, {
                                  keepOriginalText: e.target.checked,
                                })
                              }
                              className="accent-sky-400"
                            />
                            保留原文字（僅改樣式）
                          </label>
                        </div>
                        <input
                          type="text"
                          disabled={rule.keepOriginalText}
                          value={rule.replaceText}
                          onChange={(e) =>
                            updateRule(rule.id, { replaceText: e.target.value })
                          }
                          placeholder={
                            rule.keepOriginalText ? '保留搜尋到的原文字' : '輸入取代文字'
                          }
                          className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-[#243248] rounded font-mono text-slate-100 disabled:opacity-45 focus:outline-none focus:border-sky-400"
                        />
                      </div>
                    </div>

                    {/* Advanced Style Overrides */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1 border-t border-[#1A2434]">
                      <label className="col-span-2 space-y-1">
                        <span className="text-slate-400 block">指定替換字型</span>
                        <select
                          value={isCustomFont ? '__custom__' : rule.fontFamily}
                          onChange={(e) => {
                            if (e.target.value === '__custom__') {
                              updateRule(rule.id, { fontFamily: 'Calibri' });
                            } else {
                              updateRule(rule.id, { fontFamily: e.target.value });
                            }
                          }}
                          className="w-full px-2 py-1.5 bg-[#0B0F17] border border-[#243248] rounded text-slate-100"
                        >
                          {FONT_PRESETS.map((fp) => (
                            <option key={fp.label} value={fp.value}>
                              {fp.label}
                            </option>
                          ))}
                          <option value="__custom__">自行輸入字型名稱...</option>
                        </select>
                        {isCustomFont && (
                          <input
                            type="text"
                            value={rule.fontFamily}
                            onChange={(e) =>
                              updateRule(rule.id, { fontFamily: e.target.value })
                            }
                            placeholder="輸入 Word 字型名稱"
                            className="w-full mt-1 px-2 py-1 bg-[#0B0F17] border border-[#2A3950] rounded font-mono text-slate-100"
                          />
                        )}
                      </label>

                      <label className="space-y-1">
                        <span className="text-slate-400 block">字級 (pt)</span>
                        <input
                          type="number"
                          min={6}
                          max={72}
                          value={rule.fontSizePt ?? ''}
                          onChange={(e) =>
                            updateRule(rule.id, {
                              fontSizePt: e.target.value
                                ? Math.max(6, Math.min(72, Number(e.target.value)))
                                : null,
                            })
                          }
                          placeholder="不變"
                          className="w-full px-2 py-1.5 bg-[#0B0F17] border border-[#243248] rounded font-mono text-slate-100 tabular-nums"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-slate-400 block">粗體</span>
                        <select
                          value={rule.bold}
                          onChange={(e) =>
                            updateRule(rule.id, {
                              bold: e.target.value as TriStateToggle,
                            })
                          }
                          className="w-full px-2 py-1.5 bg-[#0B0F17] border border-[#243248] rounded text-slate-100"
                        >
                          <option value="keep">不變更</option>
                          <option value="on">套用粗體</option>
                          <option value="off">取消粗體</option>
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-slate-400 block">斜體</span>
                        <select
                          value={rule.italic}
                          onChange={(e) =>
                            updateRule(rule.id, {
                              italic: e.target.value as TriStateToggle,
                            })
                          }
                          className="w-full px-2 py-1.5 bg-[#0B0F17] border border-[#243248] rounded text-slate-100"
                        >
                          <option value="keep">不變更</option>
                          <option value="on">套用斜體</option>
                          <option value="off">維持正體</option>
                        </select>
                      </label>
                    </div>

                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(rule.fontColor)}
                          onChange={(e) =>
                            updateRule(rule.id, {
                              fontColor: e.target.checked ? '#1D4ED8' : '',
                            })
                          }
                          className="accent-sky-400"
                        />
                        <span>指定字體顏色</span>
                      </label>
                      {rule.fontColor && (
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={rule.fontColor}
                            onChange={(e) =>
                              updateRule(rule.id, {
                                fontColor: e.target.value.toUpperCase(),
                              })
                            }
                            className="h-6 w-6 rounded bg-transparent border border-[#243248] cursor-pointer"
                          />
                          <span className="font-mono text-slate-300">
                            {rule.fontColor}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Right: Interactive Preview + File Queue */}
      <div className="xl:col-span-6 space-y-5">
        {/* Live Interactive Test Sandbox */}
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">
              即時格式、上下標與取代規則預覽
            </h2>
            <span className="text-[11px] text-slate-400">
              可直接修改下方測試字串驗證規則效果
            </span>
          </div>

          <input
            type="text"
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono bg-[#0B0F17] border border-[#243248] rounded-lg text-slate-200 focus:outline-none focus:border-sky-400"
          />

          <div className="p-4 rounded-lg bg-white text-slate-900 border border-slate-700 leading-relaxed min-h-[72px]">
            <p
              style={{
                fontSize: `${config.applyFontSize ? Math.min(20, Math.max(12, config.fontSizePt + 2)) : 14}px`,
                color: config.applyFontColor ? config.fontColor : '#111827',
              }}
            >
              {previewSpans.map((cell, i) => {
                const fontStack = cell.fontFamily
                  ? `"${cell.fontFamily}", serif`
                  : config.applyFonts
                  ? cell.isCJK
                    ? '"DFKai-SB", "BiauKai", "標楷體", serif'
                    : '"Times New Roman", Times, serif'
                  : 'inherit';
                const style: React.CSSProperties = {
                  fontFamily: fontStack,
                  fontStyle:
                    cell.italicOverride !== undefined
                      ? cell.italicOverride
                        ? 'italic'
                        : 'normal'
                      : cell.italic
                      ? 'italic'
                      : 'normal',
                  fontWeight:
                    cell.bold !== undefined ? (cell.bold ? 700 : 400) : undefined,
                  color: cell.fontColor || undefined,
                  fontSize: cell.fontSizePt
                    ? `${Math.min(24, Math.max(11, cell.fontSizePt + 2))}px`
                    : undefined,
                };
                if (cell.script === 'superscript') {
                  return (
                    <sup key={i} style={style}>
                      {cell.ch}
                    </sup>
                  );
                }
                if (cell.script === 'subscript') {
                  return (
                    <sub key={i} style={style}>
                      {cell.ch}
                    </sub>
                  );
                }
                return (
                  <span key={i} style={style}>
                    {cell.ch}
                  </span>
                );
              })}
            </p>
          </div>
        </section>

        {/* Upload & Batch Output Queue */}
        <section className="bg-[#111827] border border-[#1F2A3C] rounded-xl p-5 min-h-[380px] flex flex-col space-y-4">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#1F2A3C] flex-wrap">
            <div className="flex items-center gap-3 flex-wrap">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  上傳並批次轉換 Word 檔案
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  本地端即時處理，支援同時選取多份 .docx 檔案
                </p>
              </div>
              {entries.length > 0 && (isProcessing || doneCount > 0) && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono tabular-nums border bg-emerald-500/15 border-emerald-400/40 text-emerald-200">
                  已完成 {doneCount}/{entries.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {doneCount > 1 && (
                <button
                  type="button"
                  onClick={downloadAllZip}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition-colors whitespace-nowrap"
                >
                  <Archive className="w-3.5 h-3.5" />
                  打包下載全部 ({doneCount})
                </button>
              )}
              <button
                type="button"
                disabled={entries.length === 0 || isProcessing}
                onClick={runConversion}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    轉換中 ({doneCount}/{entries.length})...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    開始套用格式與取代
                  </>
                )}
              </button>
            </div>
          </div>

          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files.length > 0) {
                addDocxFiles(e.dataTransfer.files);
              }
            }}
            className="cursor-pointer rounded-lg border border-dashed border-[#2A3950] bg-[#0B0F17] p-7 text-center hover:border-slate-500 transition-colors"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(e) => {
                if (e.target.files) addDocxFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <Upload className="w-7 h-7 text-sky-400 mx-auto mb-2" />
            <div className="text-sm font-medium text-slate-200">
              點擊選擇或拖曳 .docx 檔案至此
            </div>
            <div className="text-xs text-slate-500 mt-1">
              僅處理 .docx（Word 2007 以上標準格式）
            </div>
          </div>

          {entries.length > 0 && (
            <div className="divide-y divide-[#1F2A3C] border border-[#1F2A3C] rounded-lg bg-[#0D131F]">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-slate-100 font-medium truncate">
                        {entry.file.name}
                      </div>
                      <div className="text-slate-400 tabular-nums mt-0.5">
                        {entry.status === 'done'
                          ? `已完成 · 上下標 ${entry.scriptsConvertedCount} 處 · 取代 ${entry.replacementsCount} 處`
                          : entry.status === 'error'
                          ? `失敗：${entry.error}`
                          : entry.status === 'processing'
                          ? '正在套用字型、上下標與搜尋取代...'
                          : '等待處理'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {entry.status === 'processing' && (
                      <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                    )}
                    {entry.status === 'done' && entry.blob && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!entry.blob) return;
                          try {
                            const res = await saveBlobWithPicker(
                              entry.blob,
                              entry.outputFilename,
                              'docx'
                            );
                            if (res.outcome !== 'cancelled') {
                              onLog('success', `Saved ${res.savedName}`);
                            }
                          } catch (err) {
                            onLog(
                              'error',
                              `Save failed: ${err instanceof Error ? err.message : String(err)}`
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 transition-colors whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        下載轉換檔
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setEntries((prev) => prev.filter((e) => e.id !== entry.id))
                      }
                      aria-label="移除檔案"
                      className="p-1.5 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
