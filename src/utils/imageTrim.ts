export interface TrimRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes tight foreground ink bounds inside an RGBA buffer, trimming excess
 * white or off-white scanned paper margins while preserving thin lines, dots,
 * vertex labels, and light colored shading.
 */
export function findTightInkBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number
): TrimRect | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return null;
  }

  // 1. Estimate background luminance from outer border pixels (handles scanned gray paper)
  const borderLumas: number[] = [];
  const sampleStep = Math.max(1, Math.floor(Math.max(width, height) / 120));

  const pushBorderPixel = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    const a = data[idx + 3];
    if (a < 16) {
      borderLumas.push(255);
      return;
    }
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    borderLumas.push(0.299 * r + 0.587 * g + 0.114 * b);
  };

  for (let x = 0; x < width; x += sampleStep) {
    pushBorderPixel(x, 0);
    pushBorderPixel(x, height - 1);
  }
  for (let y = 0; y < height; y += sampleStep) {
    pushBorderPixel(0, y);
    pushBorderPixel(width - 1, y);
  }

  borderLumas.sort((a, b) => a - b);
  const p75 = borderLumas[Math.floor(borderLumas.length * 0.75)] ?? 255;
  const bgLuma = Math.max(215, Math.min(255, p75));
  const inkLumaThreshold = bgLuma - 18;
  const inkChromaThreshold = 22;

  // 2. Count foreground ink pixels per row and per column
  const rowInk = new Uint32Array(height);
  const colInk = new Uint32Array(width);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x * 4;
      const a = data[idx + 3];
      if (a < 16) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (luma < inkLumaThreshold || chroma > inkChromaThreshold) {
        rowInk[y]++;
        colInk[x]++;
      }
    }
  }

  const scanBounds = (minInkPerLine: number): TrimRect | null => {
    let top = 0;
    while (top < height && rowInk[top] < minInkPerLine) top++;
    if (top >= height) return null;

    let bottom = height - 1;
    while (bottom > top && rowInk[bottom] < minInkPerLine) bottom--;

    let left = 0;
    while (left < width && colInk[left] < minInkPerLine) left++;
    if (left >= width) return null;

    let right = width - 1;
    while (right > left && colInk[right] < minInkPerLine) right--;

    return {
      x: left,
      y: top,
      width: right - left + 1,
      height: bottom - top + 1,
    };
  };

  // Ignore isolated 1px JPEG/scan dust on larger crops, falling back to >=1 if needed
  const strictThreshold = width >= 64 && height >= 64 ? 2 : 1;
  const tight = scanBounds(strictThreshold) ?? scanBounds(1);
  if (!tight) {
    return null;
  }

  // 3. Add a crisp, small breathing margin (4-8 px) so edges and labels never touch border
  const margin = Math.max(
    4,
    Math.min(8, Math.round(Math.min(tight.width, tight.height) * 0.015))
  );

  const x = Math.max(0, tight.x - margin);
  const y = Math.max(0, tight.y - margin);
  const right = Math.min(width - 1, tight.x + tight.width - 1 + margin);
  const bottom = Math.min(height - 1, tight.y + tight.height - 1 + margin);

  return {
    x,
    y,
    width: right - x + 1,
    height: bottom - y + 1,
  };
}
