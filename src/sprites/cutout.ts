// 本地纯色背景抠图，移植自 ST-GaL src/studio/cutout.ts：从四边洪水填充，去掉与背景色相近且与边缘连通的像素，
// 再对贴着背景的前景边缘按颜色距离羽化。只处理纯色（白底）立绘，不调用任何接口。

export interface CutoutOptions {
  /** 颜色距离阈值（RGB 欧氏距离 0–255），越大去得越多。 */
  tolerance: number;
  /** 羽化：贴着背景的前景像素按与背景色的距离给半透明，消除白边。 */
  feather: boolean;
}
export const DEFAULT_CUTOUT: Readonly<CutoutOptions> = Object.freeze({ tolerance: 40, feather: true });
export const CUTOUT_TOLERANCE = Object.freeze({ min: 1, max: 160 });

export function cutoutProblem(options: CutoutOptions) {
  const t = options.tolerance;
  return Number.isInteger(t) && t >= CUTOUT_TOLERANCE.min && t <= CUTOUT_TOLERANCE.max ? '' : `抠图阈值须为 ${CUTOUT_TOLERANCE.min}–${CUTOUT_TOLERANCE.max} 的整数`;
}

/** 背景色：四角各 4×4 像素的逐通道中位数。 */
function sampleBackground(data: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (const [cx, cy] of [[0, 0], [w - 4, 0], [0, h - 4], [w - 4, h - 4]] as const) {
    for (let y = Math.max(0, cy); y < Math.min(h, cy + 4); y++) for (let x = Math.max(0, cx); x < Math.min(w, cx + 4); x++) {
      const i = (y * w + x) * 4; rs.push(data[i]!); gs.push(data[i + 1]!); bs.push(data[i + 2]!);
    }
  }
  const median = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1] ?? 255;
  return [median(rs), median(gs), median(bs)];
}

/** 原地修改 RGBA 数据，返回去掉的像素数。 */
export function removeBackground(data: Uint8ClampedArray, w: number, h: number, options: CutoutOptions = DEFAULT_CUTOUT): number {
  if (!(w > 0 && h > 0) || data.length !== w * h * 4) throw new Error('抠图像素数据尺寸不符');
  const [br, bg, bb] = sampleBackground(data, w, h), tol2 = options.tolerance * options.tolerance;
  const dist2 = (p: number) => { const i = p * 4, dr = data[i]! - br, dg = data[i + 1]! - bg, db = data[i + 2]! - bb; return dr * dr + dg * dg + db * db; };
  const seen = new Uint8Array(w * h), queue = new Int32Array(w * h), mask = new Uint8Array(w * h);
  let head = 0, tail = 0;
  const push = (p: number) => { if (seen[p]) return; seen[p] = 1; if (dist2(p) <= tol2) queue[tail++] = p; };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (head < tail) {
    const p = queue[head++]!, x = p % w, y = (p / w) | 0;
    mask[p] = 1;
    if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
  }
  let removed = 0;
  for (let p = 0; p < w * h; p++) if (mask[p]) { data[p * 4 + 3] = 0; removed++; }
  if (options.feather) {
    const edge = tol2 * 4;
    for (let p = 0; p < w * h; p++) {
      if (mask[p]) continue;
      const x = p % w, y = (p / w) | 0;
      if (!((x > 0 && mask[p - 1]) || (x < w - 1 && mask[p + 1]) || (y > 0 && mask[p - w]) || (y < h - 1 && mask[p + w]))) continue;
      const d = dist2(p);
      if (d < edge) data[p * 4 + 3] = Math.round(data[p * 4 + 3]! * Math.sqrt(d) / Math.sqrt(edge));
    }
  }
  return removed;
}

/** 图片 Blob → 透明 PNG Blob；原图不变。 */
export async function cutoutBlob(blob: Blob, options: CutoutOptions = DEFAULT_CUTOUT): Promise<Blob> {
  const problem = cutoutProblem(options); if (problem) throw new Error(problem);
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) throw new Error('无法创建抠图画布');
    g.drawImage(bitmap, 0, 0);
    const image = g.getImageData(0, 0, canvas.width, canvas.height);
    removeBackground(image.data, canvas.width, canvas.height, options);
    g.putImageData(image, 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally { bitmap.close(); }
}
