import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { CroppedFigureAsset, DocxStyleOptions } from '../types';
import { segmentMathText } from './mathTypography';
import { repairCorruptedLatexEscapes } from './latexRepair';
import {
  parseDocumentBlocks,
  ParsedTableBlock,
  TableColumnAlign,
} from './tableParser';

const FIGURE_MARKER_REGEX = /^\s*\[\[FIG:([a-zA-Z0-9_\-]+)\]\]\s*$/;
const INLINE_FIGURE_SPLIT_REGEX = /(\[\[FIG:[a-zA-Z0-9_\-]+\]\])/g;
const CELL_LINE_BREAK_REGEX = /<br\s*\/?>/gi;

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const parts = dataUrl.split(',');
  const base64 = parts.length > 1 ? parts[1] : parts[0];
  const binaryStr = atob(base64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

function buildStyledTextRuns(line: string, options: DocxStyleOptions): TextRun[] {
  const colorHex = options.fontColor.replace('#', '').toUpperCase();
  const halfPoints = Math.round(options.fontSizePt * 2);
  const segments = segmentMathText(line, {
    convertScripts: options.convertScripts,
  });

  if (segments.length === 0) {
    return [
      new TextRun({
        text: '',
        size: halfPoints,
        color: colorHex,
        font: {
          name: 'Times New Roman',
          ascii: 'Times New Roman',
          hAnsi: 'Times New Roman',
          cs: 'Times New Roman',
          eastAsia: '標楷體',
        },
      }),
    ];
  }

  return segments.map((seg) => {
    const isItalic = options.italicMath ? seg.italic : false;
    return new TextRun({
      text: seg.text,
      size: halfPoints,
      color: colorHex,
      italics: isItalic,
      superScript: seg.script === 'superscript',
      subScript: seg.script === 'subscript',
      font: {
        name: seg.isCJK ? '標楷體' : 'Times New Roman',
        ascii: 'Times New Roman',
        hAnsi: 'Times New Roman',
        cs: 'Times New Roman',
        eastAsia: '標楷體',
      },
    });
  });
}

function buildFigureParagraph(fig: CroppedFigureAsset): Paragraph {
  const maxWidthPx = 440;
  const maxHeightPx = 320;
  let targetW = fig.displayWidth || fig.width || 300;
  let targetH = fig.displayHeight || fig.height || 200;

  if (targetW > maxWidthPx) {
    const ratio = maxWidthPx / targetW;
    targetW = Math.round(targetW * ratio);
    targetH = Math.round(targetH * ratio);
  }
  if (targetH > maxHeightPx) {
    const ratio = maxHeightPx / targetH;
    targetW = Math.round(targetW * ratio);
    targetH = Math.round(targetH * ratio);
  }

  const imageBytes = dataUrlToUint8Array(fig.dataUrl);

  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 120, after: 120 },
    children: [
      new ImageRun({
        data: imageBytes,
        type: 'png',
        transformation: {
          width: Math.max(40, targetW),
          height: Math.max(40, targetH),
        },
      }),
    ],
  });
}

function mapTableAlign(align: TableColumnAlign): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (align === 'left') return AlignmentType.LEFT;
  if (align === 'right') return AlignmentType.RIGHT;
  return AlignmentType.CENTER;
}

function buildNativeWordTable(
  block: ParsedTableBlock,
  options: DocxStyleOptions
): Table {
  const colCount = Math.max(1, block.alignments.length);
  const colWidthPct = Number((100 / colCount).toFixed(2));
  const thinBorder = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: '333333',
  };

  const tableRows = block.rows.map((rowCells, rowIdx) => {
    const isHeaderRow = block.hasHeader && rowIdx === 0;
    const cells = rowCells.map((cellText, colIdx) => {
      const cellAlign = mapTableAlign(block.alignments[colIdx] ?? 'center');
      const cellLines = cellText.split(CELL_LINE_BREAK_REGEX);
      const cellParagraphs = cellLines.map(
        (subLine) =>
          new Paragraph({
            alignment: cellAlign,
            spacing: { before: 20, after: 20, line: 260 },
            children: buildStyledTextRuns(subLine.trim(), options),
          })
      );

      return new TableCell({
        width: { size: colWidthPct, type: WidthType.PERCENTAGE },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 80, bottom: 80, left: 120, right: 120 },
        shading: isHeaderRow
          ? { type: ShadingType.CLEAR, fill: 'F3F4F6' }
          : undefined,
        children: cellParagraphs,
      });
    });

    return new TableRow({
      tableHeader: isHeaderRow,
      cantSplit: true,
      children: cells,
    });
  });

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    alignment: AlignmentType.CENTER,
    borders: {
      top: thinBorder,
      bottom: thinBorder,
      left: thinBorder,
      right: thinBorder,
      insideHorizontal: thinBorder,
      insideVertical: thinBorder,
    },
    rows: tableRows,
  });
}

export async function generateMathDocxBlob(
  text: string,
  figures: CroppedFigureAsset[],
  options: DocxStyleOptions
): Promise<Blob> {
  const figureMap = new Map<string, CroppedFigureAsset>();
  for (const fig of figures) {
    if (fig.included) {
      figureMap.set(fig.id, fig);
    }
  }

  const safeText = repairCorruptedLatexEscapes(text);
  const blocks = parseDocumentBlocks(safeText);
  const docChildren: Array<Paragraph | Table> = [];

  for (const block of blocks) {
    if (block.type === 'table') {
      docChildren.push(buildNativeWordTable(block, options));
      // Small breathing space after a table
      docChildren.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [],
        })
      );
      continue;
    }

    const rawLine = block.text;

    // Case 1: Dedicated figure marker line
    const fullMarkerMatch = FIGURE_MARKER_REGEX.exec(rawLine);
    if (fullMarkerMatch) {
      const figId = fullMarkerMatch[1];
      const fig = figureMap.get(figId);
      if (fig) {
        docChildren.push(buildFigureParagraph(fig));
      } else {
        docChildren.push(
          new Paragraph({
            spacing: { before: 80, after: 80 },
            children: buildStyledTextRuns('[*********** 缺圖 ***********]', options),
          })
        );
      }
      continue;
    }

    // Case 2: Line contains inline figure marker(s) mixed with text
    if (rawLine.includes('[[FIG:')) {
      const tokens = rawLine.split(INLINE_FIGURE_SPLIT_REGEX);
      for (const token of tokens) {
        if (!token) continue;
        const innerMatch = /^\[\[FIG:([a-zA-Z0-9_\-]+)\]\]$/.exec(token);
        if (innerMatch) {
          const fig = figureMap.get(innerMatch[1]);
          if (fig) {
            docChildren.push(buildFigureParagraph(fig));
          } else {
            docChildren.push(
              new Paragraph({
                spacing: { before: 80, after: 80 },
                children: buildStyledTextRuns('[*********** 缺圖 ***********]', options),
              })
            );
          }
        } else if (token.trim().length > 0) {
          docChildren.push(
            new Paragraph({
              spacing: { after: 60, line: 276 },
              children: buildStyledTextRuns(token, options),
            })
          );
        }
      }
      continue;
    }

    // Case 3: Blank line
    if (rawLine.trim().length === 0) {
      docChildren.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [],
        })
      );
      continue;
    }

    // Case 4: Standard text line with mathematical typography & optional native super/subscript
    docChildren.push(
      new Paragraph({
        spacing: { after: 60, line: 276 },
        children: buildStyledTextRuns(rawLine, options),
      })
    );
  }

  const colorHex = options.fontColor.replace('#', '').toUpperCase();
  const halfPoints = Math.round(options.fontSizePt * 2);

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            size: halfPoints,
            color: colorHex,
            font: {
              name: 'Times New Roman',
              ascii: 'Times New Roman',
              hAnsi: 'Times New Roman',
              cs: 'Times New Roman',
              eastAsia: '標楷體',
            },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1134, // 2cm
              right: 1134,
              bottom: 1134,
              left: 1134,
            },
          },
        },
        children: docChildren,
      },
    ],
  });

  return Packer.toBlob(doc);
}
