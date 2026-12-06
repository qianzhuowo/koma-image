import { useDrawing } from "../../app/drawing.ts";
import { useShell } from "../../app/shell";
import { message, useUi } from "../../app/ui.ts";
import { referenceLabel } from "../../domain/refill.ts";

/**
 * 回填到当前画板／新画板 for every list of IMAGE records (side bar, IMAGE history, HOME): switch to IMAGE, fill
 * the recipe through `drawing.refill` and say what was left out. Generation stays the user's own click.
 */
export function useRefill() {
  const { drawing } = useDrawing(), { router } = useShell(), ui = useUi();
  async function refill(params: () => Promise<Readonly<Record<string, unknown>>> | Readonly<Record<string, unknown>>, board: "current" | "new", read?: (assetId: string) => Promise<Blob | null>) {
    try {
      const recipe = await params();
      router.switchWorkspace("image");
      const result = await drawing.refill(recipe, board, read);
      if (!result) return false;
      const notes = [
        ...(result.model ? [`模型 ${result.model} 不在当前连接里，已保留当前模型`] : []),
        ...(result.missing.length ? [`参考图缺失，已跳过：${result.missing.map(referenceLabel).join("、")}`] : []),
      ];
      ui.toast(`已回填 ${result.applied} 项参数到${board === "new" ? "新画板" : "当前画板"}，未生成${notes.length ? `。${notes.join("；")}` : ""}`, notes.length ? "warn" : "ok");
      return true;
    } catch (error) { ui.toast(message(error), "err"); return false; }
  }
  return { refill };
}
