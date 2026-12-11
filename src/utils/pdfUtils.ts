import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';

// Bundle-safe local worker URL for pdfjs-dist in Vite
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export interface RenderedPageImage {
  pageIndex: number;
  dataUrl: string;
  base64: string;
  mimeType: string;
  width: number;
  height: number;
}

export async function renderPdfToPageImages(
  file: File,
  scale = 1.8,
  onProgress?: (current: number, total: number) => void
): Promise<RenderedPageImage[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const pages: RenderedPageImage[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.(pageNum, totalPages);
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('瀏覽器無法建立 Canvas 繪圖環境。');

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    await page.render({
      canvasContext: ctx,
      viewport,
      canvas,
    }).promise;

    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] || '';

    pages.push({
      pageIndex: pageNum - 1,
      dataUrl,
      base64,
      mimeType: 'image/png',
      width: canvas.width,
      height: canvas.height,
    });
  }

  return pages;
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
        // Normalize to PNG/JPEG cleanly and get exact pixel dimensions
        const canvas = document.createElement('canvas');
        const maxDim = 2200;
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
        }
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('無法建立 Canvas 環境'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const normalizedUrl = canvas.toDataURL('image/png');
        const base64 = normalizedUrl.split(',')[1] || '';
        resolve({
          pageIndex,
          dataUrl: normalizedUrl,
          base64,
          mimeType: 'image/png',
          width: w,
          height: h,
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

      // Add a small clean padding (~1.2% of image dimension) so vertex labels never clip
      const padX = Math.round(w * 0.012);
      const padY = Math.round(h * 0.012);

      const sx = Math.max(0, Math.floor((clampedXmin / 1000) * w) - padX);
      const sy = Math.max(0, Math.floor((clampedYmin / 1000) * h) - padY);
      const ex = Math.min(w, Math.ceil((clampedXmax / 1000) * w) + padX);
      const ey = Math.min(h, Math.ceil((clampedYmax / 1000) * h) + padY);

      const cropW = ex - sx;
      const cropH = ey - sy;

      if (cropW < 16 || cropH < 16) {
        resolve(null);
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = cropW;
      canvas.height = cropH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cropW, cropH);
      ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, cropW, cropH);

      resolve({
        dataUrl: canvas.toDataURL('image/png'),
        width: cropW,
        height: cropH,
      });
    };
    img.src = pageDataUrl;
  });
}

export async function getPdfPageCount(file: File): Promise<number> {
  const bytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
    const bytes = await item.file.arrayBuffer();
    const srcPdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const indices = parsePageRangeString(item.pageRange, srcPdf.getPageCount());
    if (indices.length === 0) continue;
    const copiedPages = await mergedPdf.copyPages(srcPdf, indices);
    for (const page of copiedPages) {
      mergedPdf.addPage(page);
    }
  }

  return mergedPdf.save();
}

export interface CropMarginPercent {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export async function trimAndCropSinglePdf(
  file: File,
  selectedPageIndices: number[],
  margins: CropMarginPercent
): Promise<Uint8Array> {
  const bytes = await file.arrayBuffer();
  const srcPdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const outPdf = await PDFDocument.create();

  const validIndices = selectedPageIndices.filter(
    (idx) => idx >= 0 && idx < srcPdf.getPageCount()
  );

  const copiedPages = await outPdf.copyPages(srcPdf, validIndices);

  const topFrac = Math.max(0, Math.min(45, margins.top)) / 100;
  const bottomFrac = Math.max(0, Math.min(45, margins.bottom)) / 100;
  const leftFrac = Math.max(0, Math.min(45, margins.left)) / 100;
  const rightFrac = Math.max(0, Math.min(45, margins.right)) / 100;
  const hasCrop = topFrac > 0 || bottomFrac > 0 || leftFrac > 0 || rightFrac > 0;

  for (const page of copiedPages) {
    if (hasCrop) {
      const box = page.getCropBox() || page.getMediaBox();
      const newX = box.x + box.width * leftFrac;
      const newY = box.y + box.height * bottomFrac;
      const newW = Math.max(36, box.width * (1 - leftFrac - rightFrac));
      const newH = Math.max(36, box.height * (1 - topFrac - bottomFrac));
      page.setCropBox(newX, newY, newW, newH);
      page.setMediaBox(newX, newY, newW, newH);
    }
    outPdf.addPage(page);
  }

  return outPdf.save();
}
