export type TableColumnAlign = 'left' | 'center' | 'right';

export interface ParsedTableBlock {
  type: 'table';
  hasHeader: boolean;
  alignments: TableColumnAlign[];
  rows: string[][];
}

export interface ParsedTextLineBlock {
  type: 'line';
  text: string;
}

export type ParsedDocBlock = ParsedTableBlock | ParsedTextLineBlock;

const SEPARATOR_CELL_REGEX = /^:?-{2,}:?$/;

/**
 * Splits a single pipe-delimited table row into cells while preserving `|`
 * inside `$...$` math spans (e.g. `$P(A|B)$`, `$|x|$`) and escaped `\|`.
 */
export function splitTableRowCells(rawLine: string): string[] | null {
  const trimmed = rawLine.trim();
  if (!trimmed.includes('|')) return null;

  let core = trimmed;
  if (core.startsWith('|')) core = core.slice(1);
  if (core.endsWith('|') && !core.endsWith('\\|')) core = core.slice(0, -1);

  const cells: string[] = [];
  let buf = '';
  let inDollar = false;

  for (let i = 0; i < core.length; i++) {
    const ch = core[i];

    // Escaped pipe `\|` stays literal `|`
    if (ch === '\\' && core[i + 1] === '|') {
      buf += '|';
      i++;
      continue;
    }

    // Track unescaped `$` math boundaries
    if (ch === '$' && (i === 0 || core[i - 1] !== '\\')) {
      inDollar = !inDollar;
      buf += ch;
      continue;
    }

    if (ch === '|' && !inDollar) {
      cells.push(buf.trim());
      buf = '';
      continue;
    }

    buf += ch;
  }

  cells.push(buf.trim());
  return cells.length >= 2 ? cells : null;
}

function parseSeparatorRow(rawLine: string): TableColumnAlign[] | null {
  const trimmed = rawLine.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return null;

  const cells = splitTableRowCells(trimmed);
  if (!cells || cells.length < 2) return null;

  const aligns: TableColumnAlign[] = [];
  for (const cell of cells) {
    const compact = cell.replace(/\s+/g, '');
    if (!SEPARATOR_CELL_REGEX.test(compact)) {
      return null;
    }
    const startsColon = compact.startsWith(':');
    const endsColon = compact.endsWith(':');
    if (startsColon && endsColon) {
      aligns.push('center');
    } else if (endsColon) {
      aligns.push('right');
    } else if (startsColon) {
      aligns.push('left');
    } else {
      aligns.push('center');
    }
  }

  return aligns;
}

function isBorderedPipeRow(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|') || trimmed.endsWith('\\|')) {
    return false;
  }
  const cells = splitTableRowCells(trimmed);
  return Boolean(cells && cells.length >= 2);
}

function normalizeRowWidths(rows: string[][], alignments: TableColumnAlign[]): {
  rows: string[][];
  alignments: TableColumnAlign[];
} {
  const colCount = Math.max(...rows.map((r) => r.length), alignments.length);
  const normRows = rows.map((r) => {
    if (r.length === colCount) return r;
    if (r.length > colCount) return r.slice(0, colCount);
    return [...r, ...Array<string>(colCount - r.length).fill('')];
  });
  const normAligns: TableColumnAlign[] = Array.from(
    { length: colCount },
    (_, idx) => alignments[idx] ?? 'center'
  );
  return { rows: normRows, alignments: normAligns };
}

/**
 * Splits OCR document lines into standard text lines and structured table blocks,
 * safely ignoring math expressions containing absolute value bars like `|x - 1| = 5`.
 */
export function parseDocumentBlocks(text: string): ParsedDocBlock[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ParsedDocBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const nextLine = i + 1 < lines.length ? lines[i + 1] : '';

    // Case 1: Standard Markdown pipe table (header row + `|---|---|` separator row)
    const headerCells = splitTableRowCells(line);
    const sepAligns = headerCells ? parseSeparatorRow(nextLine) : null;
    if (headerCells && sepAligns) {
      const tableRows: string[][] = [headerCells];
      let j = i + 2;
      while (j < lines.length) {
        const candidate = lines[j];
        if (candidate.trim().length === 0) break;
        if (parseSeparatorRow(candidate)) {
          j++;
          continue;
        }
        const rowCells = splitTableRowCells(candidate);
        if (!rowCells) break;
        tableRows.push(rowCells);
        j++;
      }

      const normalized = normalizeRowWidths(tableRows, sepAligns);
      blocks.push({
        type: 'table',
        hasHeader: true,
        alignments: normalized.alignments,
        rows: normalized.rows,
      });
      i = j;
      continue;
    }

    // Case 2: Consecutive bordered pipe rows without separator (e.g. horizontal x/y value table)
    if (isBorderedPipeRow(line) && isBorderedPipeRow(nextLine)) {
      const tableRows: string[][] = [];
      let j = i;
      while (j < lines.length && isBorderedPipeRow(lines[j])) {
        const rowCells = splitTableRowCells(lines[j]);
        if (!rowCells) break;
        tableRows.push(rowCells);
        j++;
      }

      if (tableRows.length >= 2) {
        const normalized = normalizeRowWidths(tableRows, []);
        blocks.push({
          type: 'table',
          hasHeader: false,
          alignments: normalized.alignments,
          rows: normalized.rows,
        });
        i = j;
        continue;
      }
    }

    blocks.push({ type: 'line', text: line });
    i++;
  }

  return blocks;
}
