/** The connection a history file recorded: display name and model only (never its id, URL or key). */
export interface SavedConnection { readonly name: string; readonly model: string }
export interface ConnectionHint extends SavedConnection {
  /** Where 「切换过去」 goes: a connection found by display name whose picked models include the saved one. */
  readonly target: { readonly connectionId: string; readonly model: string } | null;
  /** Why there is nothing to switch to. */
  readonly reason: "connection" | "model" | null;
}

/**
 * Compares the connection a reopened conversation last used with ASK's current choice. Same name and same model,
 * or nothing recorded, give no hint. The saved connection is looked up by display name among the reasoning
 * connections; it is a switch target only when exactly one has that name and the saved model is among its picks.
 */
export function connectionDifference(
  saved: SavedConnection | null | undefined,
  current: SavedConnection,
  connections: readonly { readonly id: string; readonly name: string }[],
  picks: (connectionId: string) => readonly string[],
): ConnectionHint | null {
  const name = saved?.name.trim() ?? "", model = saved?.model.trim() ?? "";
  if (!model && !name) return null;
  if (name === current.name.trim() && model === current.model.trim()) return null;
  const named = name ? connections.filter(c => c.name.trim() === name) : [];
  if (named.length !== 1) return { name, model, target: null, reason: "connection" };
  if (!model || !picks(named[0].id).includes(model)) return { name, model, target: null, reason: "model" };
  return { name, model, target: { connectionId: named[0].id, model }, reason: null };
}
