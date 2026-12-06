import { reuseFields } from "./drawing.ts";
import type { DrawingForm } from "./drawing.ts";
import { sourceRecipe } from "./image-parameters.ts";
import { readReferences } from "./nai-references.ts";
import type { NaiReferences, ReferenceKind } from "./nai-references.ts";
import { sameValue } from "./characters.ts";

/** A reference that could not be brought back: which list, its 1-based place there. */
export interface MissingReference { readonly kind: ReferenceKind; readonly index: number }
export const referenceLabel = (r: MissingReference) => `${r.kind === "vibe" ? "Vibe" : "Precise"} 第 ${r.index} 张`;

/**
 * The fields a history recipe fills back, through the same reuse mapping as the import sheet and HOME's
 * 「读取参数到绘图」 (`reuseFields` → `prepareDrawingFields`). Reference rows whose source image is not available
 * are left out and listed; a list left empty no longer stays the active kind.
 */
export function refillFields(params: Readonly<Record<string, unknown>>, available: (assetId: string, kind: ReferenceKind) => boolean) {
  const fields: Record<string, unknown> = reuseFields({ params: sourceRecipe(params) as never });
  const missing: MissingReference[] = [];
  if (fields.naiReferences) {
    const refs = readReferences(fields.naiReferences);
    const keep = (kind: ReferenceKind) => refs[kind].filter((r, i) => available(r.assetId, kind) || (missing.push({ kind, index: i + 1 }), false));
    const next: NaiReferences = { ...refs, vibe: keep("vibe"), precise: keep("precise") };
    if (next.active && !next[next.active].length) next.active = null;
    fields.naiReferences = next;
  }
  return { fields, missing };
}
/** Reference asset ids a recipe uses, both lists, in order. */
export function recipeReferenceIds(params: Readonly<Record<string, unknown>>) {
  const fields = reuseFields({ params: sourceRecipe(params) as never }) as { naiReferences?: unknown };
  if (!fields.naiReferences) return [];
  const refs = readReferences(fields.naiReferences);
  return [...refs.vibe.map(r => ({ kind: "vibe" as const, assetId: r.assetId })), ...refs.precise.map(r => ({ kind: "precise" as const, assetId: r.assetId }))];
}

/* Generation parameters a refill replaces. Seed and batch count are left out: a random seed is recorded as the
   number it drew, so comparing it would always count as an edit. */
const compared = ["prompt", "negative", "model", "sampler", "width", "height", "steps", "scale", "cfgRescale", "noiseSchedule", "varietyPlus",
  "naiMode", "complexity", "qualityPreset", "negativePreset", "transparentBg", "characters", "placement", "naiReferences"] as const satisfies readonly (keyof DrawingForm)[];
/**
 * Whether the board holds edits not generated yet: `generated` is the form its latest picture was made from (the
 * same reuse mapping), null when the board has none — then any typed prompt, character or reference counts.
 */
export function unsavedBoardEdits(form: Readonly<DrawingForm>, generated: Partial<DrawingForm> | null) {
  if (!generated) return !!(form.prompt.trim() || form.negative.trim() || form.characters.length || form.naiReferences.vibe.length || form.naiReferences.precise.length);
  return compared.some(key => key in generated && !sameValue(form[key], generated[key]));
}
