import { hasOriginal } from './drawing.ts';
import type { HistoryRecord } from './drawing.ts';

/** Newest first. A failed thumbnail must never discard the only usable image. */
export function releaseHistoryOriginals(records: readonly HistoryRecord[], limit: number, protectedIds: ReadonlySet<string>): HistoryRecord[] {
  return records.map((record, index) => {
    if (!limit || index < limit || protectedIds.has(record.id) || !hasOriginal(record) || !record.thumbBlob?.size) return record;
    const { blob, ...metadata } = record;
    return { ...metadata, thumbBlob: record.thumbBlob, originalMime: blob.type };
  });
}

/** One IMAGE record in the `images` section of history/index.json. */
export interface ImageSummary {
  readonly id: string;
  readonly createdAt: number;
  /** Local `YYYYMMDD`: the record's folder under history/images/. */
  readonly day: string;
  readonly width: number;
  readonly height: number;
  /** File names inside the day folder; `file` is null once capacity cleanup removed the original. */
  readonly file: string | null;
  readonly type: string;
  readonly thumb: string | null;
  readonly prompt: string;
  readonly favorite: boolean;
  readonly bytes: { readonly original: number; readonly thumb: number; readonly recipe: number };
}
export const validImageSummary = (row: unknown) => {
  const s = row as ImageSummary;
  return !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.createdAt === 'number' && /^\d{8}$/.test(String(s.day))
    && (s.file === null || typeof s.file === 'string') && (s.thumb === null || typeof s.thumb === 'string') && !!s.bytes && typeof s.bytes.original === 'number';
};

/** Capacity of the IMAGE history on disk: unlimited (default), a size, or how long originals are kept. */
export const HISTORY_CAPACITIES = Object.freeze({
  unlimited: { label: '不限', bytes: 0, days: 0 },
  '2GB': { label: '2 GB', bytes: 2 * 1024 ** 3, days: 0 },
  '5GB': { label: '5 GB', bytes: 5 * 1024 ** 3, days: 0 },
  '10GB': { label: '10 GB', bytes: 10 * 1024 ** 3, days: 0 },
  '30d': { label: '原图保留 30 天', bytes: 0, days: 30 },
  '90d': { label: '原图保留 90 天', bytes: 0, days: 90 },
  '365d': { label: '原图保留 365 天', bytes: 0, days: 365 },
});
export type HistoryCapacity = keyof typeof HISTORY_CAPACITIES;
export const readHistoryCapacity = (value: unknown): HistoryCapacity => typeof value === 'string' && value in HISTORY_CAPACITIES ? value as HistoryCapacity : 'unlimited';
export const recordBytes = (s: ImageSummary) => (s.file ? s.bytes.original : 0) + s.bytes.thumb + s.bytes.recipe;

/**
 * What cleanup removes, oldest first, never touching protected records (favorites, records an ASK conversation
 * refers to, and records in use on this page). A size limit first removes originals and keeps the thumbnail and
 * recipe; only when those alone still exceed it (and the protected records alone do not) are whole records
 * removed. A day limit removes only originals.
 */
export function capacityPlan(rows: readonly ImageSummary[], capacity: HistoryCapacity, protectedIds: ReadonlySet<string>, now = Date.now()) {
  const limit = HISTORY_CAPACITIES[capacity], dropOriginals: string[] = [], dropRecords: string[] = [];
  const free = [...rows].filter(r => !protectedIds.has(r.id) && !r.favorite).sort((a, b) => a.createdAt - b.createdAt);
  if (limit.days) {
    const before = now - limit.days * 86_400_000;
    for (const r of free) if (r.file && r.createdAt < before) dropOriginals.push(r.id);
    return { dropOriginals, dropRecords };
  }
  if (!limit.bytes) return { dropOriginals, dropRecords };
  let total = rows.reduce((sum, r) => sum + recordBytes(r), 0);
  for (const r of free) {
    if (total <= limit.bytes) break;
    if (r.file) { dropOriginals.push(r.id); total -= r.bytes.original; }
  }
  // Whole records go only when that can bring the total under the limit: protected records alone over it
  // would otherwise cost every free thumbnail for nothing.
  const protectedBytes = rows.filter(r => !free.includes(r)).reduce((sum, r) => sum + recordBytes(r), 0);
  if (protectedBytes < limit.bytes) for (const r of free) {
    if (total <= limit.bytes) break;
    dropRecords.push(r.id); total -= r.bytes.thumb + r.bytes.recipe;
  }
  return { dropOriginals: dropOriginals.filter(id => !dropRecords.includes(id)), dropRecords };
}
