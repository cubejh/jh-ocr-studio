import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import { findTightInkBounds } from './imageTrim';

// Bundle-safe local worker URL for pdfjs-dist in Vite
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

const MAX_RENDER_SIDE_PX = 2048;
const MAX_RENDER_AREA_PX = 4_200_000;
const PNG_TO_JPEG_BASE64_THRESHOLD = 1_400_000; // ~1.05 MB binary

export interface RenderedPageImage {
  pageIndex: number;
  dataUrl: string;
  base64: string;
  mimeType: string;
  width: number;
  height: number;
}

function getPdfJsAssetBase(): string {
  const base = import.meta.env.BASE_URL || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

function formatPdfLoadError(err: unknown, filename: string): Error {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name?: unknown }).name || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err);
  const lower = `${name} ${msg}`.toLowerCase();

  if (lower.includes('password') || lower.includes('encrypted')) {
    return new Error(`「${filename}」受密碼保護或權限加密，請先解除密碼後再上傳。`);
  }
  if (lower.includes('invalidpdf') || lower.includes('invalid pdf') || lower.includes('missingpdf')) {
    return new Error(`「${filename}」不是有效的 PDF 檔案或檔案已損毀。`);
  }
  return new Error(`讀取「${filename}」失敗：${msg}`);
}

function encodeCanvasForOcr(canvas: HTMLCanvasElement): {
  dataUrl: string;
  base64: string;
  mimeType: string;
} {
  const pngUrl = canvas.toDataURL('image/png');
  const pngBase64 = pngUrl.split(',')[1] || '';
  if (pngBase64.length <= PNG_TO_JPEG_BASE64_THRESHOLD) {
    return { dataUrl: pngUrl, base64: pngBase64, mimeType: 'image/png' };
  }

  // Scanned/photographed pages compress dramatically as opaque high-quality JPEG
  // while keeping OCR text crisp and preventing Gemini 20MB payload overflows.
  const jpegUrl = canvas.toDataURL('image/jpeg', 0.88);
  const jpegBase64 = jpegUrl.split(',')[1] || '';
  if (jpegBase64.length < pngBase64.length) {
    return { dataUrl: jpegUrl, base64: jpegBase64, mimeType: 'image/jpeg' };
  }
  return { dataUrl: pngUrl, base64: pngBase64, mimeType: 'image/png' };
}

export async function renderPdfToPageImages(
  file: File,
  scale = 1.8,
  onProgress?: (current: number, total: number) => void
): Promise<RenderedPageImage[]> {
  const arrayBuffer = await file.arrayBuffer();
  const assetBase = getPdfJsAssetBase();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    cMapUrl: `${assetBase}pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assetBase}pdfjs/standard_fonts/`,
    useSystemFonts: true,
    enableXfa: true,
  });

  let pdf: Awaited<typeof loadingTask.promise>;
  try {
    pdf = await loadingTask.promise;
  } catch (err) {
    await loadingTask.destroy().catch(() => undefined);
    throw formatPdfLoadError(err, file.name);
  }

  try {
    const totalPages = pdf.numPages;
    if (totalPages === 0) {
      throw new Error(`「${file.name}」不包含任何頁面。`);
    }

    const pages: RenderedPageImage[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      onProgress?.(pageNum, totalPages);
      const page = await pdf.getPage(pageNum);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        let effectiveScale = scale;
        const maxBaseSide = Math.max(baseViewport.width, baseViewport.height);
        if (maxBaseSide * effectiveScale > MAX_RENDER_SIDE_PX) {
          effectiveScale = MAX_RENDER_SIDE_PX / maxBaseSide;
        }
        const projectedArea =
          baseViewport.width * effectiveScale * baseViewport.height * effectiveScale;
        if (projectedArea > MAX_RENDER_AREA_PX) {
          effectiveScale *= Math.sqrt(MAX_RENDER_AREA_PX / projectedArea);
        }

        const viewport = page.getViewport({ scale: Math.max(0.5, effectiveScale) });
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('瀏覽器無法建立 Canvas 繪圖環境。');

        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));

        // Always paint an opaque white backdrop first so transparent PDFs never render dark/unreadable
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        }).promise;

        const encoded = encodeCanvasForOcr(canvas);

        pages.push({
          pageIndex: pageNum - 1,
          dataUrl: encoded.dataUrl,
          base64: encoded.base64,
          mimeType: encoded.mimeType,
          width: canvas.width,
          height: canvas.height,
        });
      } finally {
        page.cleanup();
      }
    }

    return pages;
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

export async function readImageFileAsPage(
  file: File,
  pageIndex: number
): Promise<RenderedPageImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`讀取圖片 ${file.name} 失敗`));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error(`解析圖片 ${file.name} 尺寸失敗`));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = MAX_RENDER_SIDE_PX;
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
        }
        canvas.width = Math.max(1, w);
        canvas.height = Math.max(1, h);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('瀏覽器無法建立 Canvas 繪圖環境'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        const encoded = encodeCanvasForOcr(canvas);
        resolve({
          pageIndex,
          dataUrl: encoded.dataUrl,
          base64: encoded.base64,
          mimeType: encoded.mimeType,
          width: canvas.width,
          height: canvas.height,
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export async function cropFigureFromPage(
  pageDataUrl: string,
  bbox: { ymin: number; xmin: number; ymax: number; xmax: number }
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;

      const clampedYmin = Math.max(0, Math.min(1000, bbox.ymin));
      const clampedXmin = Math.max(0, Math.min(1000, bbox.xmin));
      const clampedYmax = Math.max(0, Math.min(1000, bbox.ymax));
      const clampedXmax = Math.max(0, Math.min(1000, bbox.xmax));

      if (clampedYmax <= clampedYmin || clampedXmax <= clampedXmin) {
        resolve(null);
        return;
      }

      // Reject obvious false-positive full-page text boxes (>85% width AND >85% height)
      const normW = clampedXmax - clampedXmin;
      const normH = clampedYmax - clampedYmin;
      if (normW > 850 && normH > 850) {
        resolve(null);
        return;
      }

      // Tiny 3px safety buffer before pixel-level whitespace trimming so edge labels never clip,
      // while excess white borders are stripped tightly right afterward.
      const safetyPad = 3;

      const sx = Math.max(0, Math.floor((clampedXmin / 1000) * w) - safetyPad);
      const sy = Math.max(0, Math.floor((clampedYmin / 1000) * h) - safetyPad);
      const ex = Math.min(w, Math.ceil((clampedXmax / 1000) * w) + safetyPad);
      const ey = Math.min(h, Math.ceil((clampedYmax / 1000) * h) + safetyPad);

      const rawCropW = ex - sx;
      const rawCropH = ey - sy;

      // Reject tiny noise or ultra-thin single-line text strips
      if (rawCropW < 24 || rawCropH < 24) {
        resolve(null);
        return;
      }
      if (rawCropH < 42 && rawCropW / rawCropH > 10) {
        resolve(null);
        return;
      }

      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = rawCropW;
      rawCanvas.height = rawCropH;
      const rawCtx = rawCanvas.getContext('2d', { willReadFrequently: true });
      if (!rawCtx) {
        resolve(null);
        return;
      }

      rawCtx.fillStyle = '#FFFFFF';
      rawCtx.fillRect(0, 0, rawCropW, rawCropH);
      rawCtx.drawImage(img, sx, sy, rawCropW, rawCropH, 0, 0, rawCropW, rawCropH);

      // Trim unnecessary outer white / off-white paper margins without clipping any ink
      const imgData = rawCtx.getImageData(0, 0, rawCropW, rawCropH);
      const tight = findTightInkBounds(imgData.data, rawCropW, rawCropH);

      if (tight && tight.width >= 12 && tight.height >= 12) {
        const outCanvas = document.createElement('canvas');
        outCanvas.width = tight.width;
        outCanvas.height = tight.height;
        const outCtx = outCanvas.getContext('2d');
        if (outCtx) {
          outCtx.fillStyle = '#FFFFFF';
          outCtx.fillRect(0, 0, tight.width, tight.height);
          outCtx.drawImage(
            rawCanvas,
            tight.x,
            tight.y,
            tight.width,
            tight.height,
            0,
            0,
            tight.width,
            tight.height
          );
          resolve({
            dataUrl: outCanvas.toDataURL('image/png'),
            width: tight.width,
            height: tight.height,
          });
          return;
        }
      }

      resolve({
        dataUrl: rawCanvas.toDataURL('image/png'),
        width: rawCropW,
        height: rawCropH,
      });
    };
    img.src = pageDataUrl;
  });
}

async function loadPdfDocumentStrictly(file: File): Promise<PDFDocument> {
  const bytes = await file.arrayBuffer();
  try {
    return await PDFDocument.load(bytes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('encrypt')) {
      throw new Error(`「${file.name}」受密碼或權限加密保護，請先解除加密後再進行分割或合併。`);
    }
    throw new Error(`讀取「${file.name}」失敗：${msg}`);
  }
}

export async function getPdfPageCount(file: File): Promise<number> {
  const doc = await loadPdfDocumentStrictly(file);
  return doc.getPageCount();
}

/**
 * Parses human-friendly 1-based page range strings like "1-3, 5, 7-9"
 * into deduplicated 0-based page indices.
 */
export function parsePageRangeString(rangeStr: string, totalPages: number): number[] {
  const trimmed = rangeStr.trim();
  if (!trimmed) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }

  const result: number[] = [];
  const seen = new Set<number>();
  const parts = trimmed.split(/[,，\s]+/).filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-');
      const start = Math.max(1, Math.min(totalPages, Number(startStr)));
      const end = Math.max(1, Math.min(totalPages, Number(endStr)));
      if (!Number.isNaN(start) && !Number.isNaN(end)) {
        const step = start <= end ? 1 : -1;
        for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
          const idx = p - 1;
          if (!seen.has(idx)) {
            seen.add(idx);
            result.push(idx);
          }
        }
      }
    } else {
      const num = Number(part);
      if (!Number.isNaN(num) && num >= 1 && num <= totalPages) {
        const idx = num - 1;
        if (!seen.has(idx)) {
          seen.add(idx);
          result.push(idx);
        }
      }
    }
  }

  return result;
}

export async function mergePdfFiles(
  items: Array<{ file: File; pageRange: string }>
): Promise<Uint8Array> {
  const mergedPdf = await PDFDocument.create();

  for (const item of items) {
    const srcPdf = await loadPdfDocumentStrictly(item.file);
    const indices = parsePageRangeString(item.pageRange, srcPdf.getPageCount());
    if (indices.length === 0) continue;
    const copiedPages = await mergedPdf.copyPages(srcPdf, indices);
    for (const page of copiedPages) {
      mergedPdf.addPage(page);
    }
  }

  return mergedPdf.save();
}

/**
 * Losslessly extracts the selected 0-based page indices from a single PDF
 * and combines them into a new PDF in the given order.
 */
export async function extractPdfPages(
  file: File,
  selectedPageIndices: number[]
): Promise<Uint8Array> {
  const srcPdf = await loadPdfDocumentStrictly(file);
  const outPdf = await PDFDocument.create();

  const validIndices = selectedPageIndices.filter(
    (idx) => idx >= 0 && idx < srcPdf.getPageCount()
  );

  const copiedPages = await outPdf.copyPages(srcPdf, validIndices);
  for (const page of copiedPages) {
    outPdf.addPage(page);
  }

  return outPdf.save();
}
