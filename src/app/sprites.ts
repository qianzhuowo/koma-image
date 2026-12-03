import { inject } from "vue";
import type { InjectionKey } from "vue";
import type { Sprites } from "../sprites/service.ts";
export const spritesKey: InjectionKey<Sprites> = Symbol("sprites");
export function useSprites() {
  const sprites = inject(spritesKey);
  if (!sprites) throw new Error("立绘服务不可用");
  return sprites;
}
