import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Terminal, Trash2 } from 'lucide-react';
import { LogLevel, TerminalLogEntry } from '../types';

interface TerminalFooterProps {
  logs: TerminalLogEntry[];
  onClear: () => void;
}

const LEVEL_STYLES: Record<LogLevel, { prefix: string; color: string }> = {
  info: { prefix: 'INFO', color: 'text-slate-400' },
  progress: { prefix: 'RUN ', color: 'text-sky-400' },
  success: { prefix: 'DONE', color: 'text-emerald-400' },
  warn: { prefix: 'WARN', color: 'text-amber-400' },
  error: { prefix: 'ERR ', color: 'text-rose-400' },
};

export const TerminalFooter: React.FC<TerminalFooterProps> = ({ logs, onClear }) => {
  const [expanded, setExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const latest = logs[logs.length - 1];

  useEffect(() => {
    if (expanded && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, expanded]);

  return (
    <footer className="fixed bottom-0 inset-x-0 z-40 bg-[#080C13] border-t border-[#1F2A3C] font-mono">
      {/* Compact single-line status bar */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-10 flex items-center justify-between gap-4 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left hover:text-white transition-colors"
        >
          <Terminal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="text-sky-300 font-semibold shrink-0">
            JH OCR tool
          </span>
          <span className="text-slate-600 shrink-0">&gt;</span>
          {latest ? (
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-slate-500 tabular-nums shrink-0">
                [{latest.timestamp}]
              </span>
              <span
                className={`font-semibold shrink-0 ${LEVEL_STYLES[latest.level].color}`}
              >
                {LEVEL_STYLES[latest.level].prefix}
              </span>
              <span className="text-slate-200 truncate">{latest.message}</span>
            </div>
          ) : (
            <span className="text-slate-500 truncate">
              就緒 — 等待上傳檔案或執行操作...
            </span>
          )}
        </button>

        <div className="flex items-center gap-3 shrink-0 text-[11px] text-slate-400 tabular-nums">
          <span>紀錄 {logs.length} 筆</span>
          {logs.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              aria-label="清除進度紀錄"
              className="text-slate-500 hover:text-slate-200 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-slate-300 hover:text-white transition-colors whitespace-nowrap"
          >
            {expanded ? (
              <>
                收合
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                展開終端機
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expandable Terminal Log Drawer */}
      {expanded && (
        <div
          ref={scrollRef}
          className="max-w-[1440px] mx-auto border-t border-[#161F30] bg-[#06090F] px-4 sm:px-6 py-3 h-48 overflow-y-auto space-y-1 text-xs"
        >
          {logs.length === 0 ? (
            <div className="text-slate-600">JH OCR tool &gt; 尚無執行進度紀錄。</div>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className="flex items-start gap-2.5 leading-relaxed">
                <span className="text-slate-500 tabular-nums shrink-0">
                  [{entry.timestamp}]
                </span>
                <span
                  className={`font-semibold shrink-0 w-10 ${LEVEL_STYLES[entry.level].color}`}
                >
                  {LEVEL_STYLES[entry.level].prefix}
                </span>
                <span className="text-slate-200 break-words">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </footer>
  );
};
