import type { CatalogModel } from '../domain/catalog.ts';

/** K4b 差分模式：表情工具 > 图生图 > 同种子换词。只按连接目录声明的能力判断。 */
export type VariantMode = 'emotion' | 'img2img' | 'seed';
/** 图生图强度的合法范围。 */
export const STRENGTH = Object.freeze({ min: 0.1, max: 0.9, default: 0.5 });
export const variantModeInfo: Readonly<Record<VariantMode, { name: string; detail: string }>> = Object.freeze({
  emotion: { name: '表情工具', detail: '当前连接支持 augment-image，在底图上直接改表情，脸和服装最一致。' },
  img2img: { name: '图生图', detail: '当前连接不支持表情工具，将用底图图生图、只换表情词（强度默认 0.5）。' },
  seed: { name: '种子模式', detail: '当前连接不支持表情工具和图生图，只能同种子换表情词重画，一致性较差。' },
});

type Capable = Pick<CatalogModel, 'connection' | 'provider' | 'profileId' | 'operations' | 'tools'>;
export function variantMode(models: readonly Capable[], connection: string): VariantMode {
  const own = models.filter(m => m.connection === connection && m.provider === 'novelai');
  // Director Tools 只走 NovelAI 官方协议，与 EDIT 的判断一致。
  if (own.some(m => m.profileId === 'nai-official-v1' && m.tools.includes('director'))) return 'emotion';
  if (own.some(m => m.operations.includes('edit') && m.tools.includes('img2img'))) return 'img2img';
  return 'seed';
}
