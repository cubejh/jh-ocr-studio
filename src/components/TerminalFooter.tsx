import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Trash2 } from 'lucide-react';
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

const MIN_HEIGHT = 36;
const COMPACT_THRESHOLD = 60;
const DEFAULT_HEIGHT = 112;

export const TerminalFooter: React.FC<TerminalFooterProps> = ({ logs, onClear }) => {
  const [height, setHeight] = useState<number>(DEFAULT_HEIGHT);
  const [isResizing, setIsResizing] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const latest = logs[logs.length - 1];
  const showLogBody = height >= COMPACT_THRESHOLD;

  useEffect(() => {
    if (showLogBody && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, showLogBody]);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = { startY: e.clientY, startHeight: height };
    setIsResizing(true);
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    const deltaY = dragStateRef.current.startY - e.clientY;
    const maxAllowed = Math.max(240, Math.floor(window.innerHeight * 0.7));
    const nextHeight = Math.max(
      MIN_HEIGHT,
      Math.min(maxAllowed, dragStateRef.current.startHeight + deltaY)
    );
    setHeight(nextHeight);
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsResizing(false);
  };

  const handleResizeDoubleClick = () => {
    setHeight((prev) => (prev <= COMPACT_THRESHOLD ? 180 : MIN_HEIGHT));
  };

  return (
    <footer
      style={{ height: `${height}px` }}
      className={`fixed bottom-0 inset-x-0 z-40 bg-[#080C13] border-t border-[#1F2A3C] font-mono flex flex-col ${
        isResizing ? 'select-none' : ''
      }`}
    >
      {/* VS Code-style top drag handle to resize terminal height */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Drag to resize terminal panel"
        title="Drag up or down to resize terminal (double-click to snap)"
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        onDoubleClick={handleResizeDoubleClick}
        className={`h-2 -mt-1 cursor-ns-resize flex items-center justify-center group touch-none shrink-0 transition-colors ${
          isResizing ? 'bg-sky-500/40' : 'hover:bg-sky-500/25'
        }`}
      >
        <div
          className={`w-10 h-1 rounded-full transition-colors ${
            isResizing ? 'bg-sky-400' : 'bg-slate-700 group-hover:bg-sky-400'
          }`}
        />
      </div>

      {/* Terminal Header Bar */}
      <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 h-8 flex items-center justify-between gap-4 text-xs shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <Terminal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="text-sky-300 font-semibold tracking-wide shrink-0">
            TERMINAL
          </span>
          {!showLogBody && (
            <>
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
                  Ready - waiting for tasks...
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0 text-[11px] text-slate-400 tabular-nums">
          <span>
            {logs.length} {logs.length === 1 ? 'log' : 'logs'}
          </span>
          {logs.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              aria-label="Clear terminal logs"
              title="Clear terminal"
              className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Terminal Output Body */}
      {showLogBody && (
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 max-w-[1440px] w-full mx-auto border-t border-[#161F30] bg-[#06090F] px-4 sm:px-6 py-2 overflow-y-auto space-y-1 text-xs"
        >
          {logs.length === 0 ? (
            <div className="text-slate-600">
              jh-ocr-studio &gt; Ready. Drag top edge to resize terminal.
            </div>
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
