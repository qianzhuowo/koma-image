import { names } from "../storage/names.ts";

/**
 * Desktop credential store: the remembered credential record lives in the Rust vault
 * (keychain master key + encrypted file), not in WebView localStorage. Reads are served from
 * the record loaded at startup; a write resolves only after the vault confirmed it, so the
 * credential vault keeps its "publish after both stores succeed" rule.
 */
export type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
export interface CredentialStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
}

export function createKeychainStore(invoke: Invoke, initial: string | null): CredentialStore {
  let text = initial;
  const only = (key: string) => {
    if (key !== names.credentials) throw new Error("系统钥匙串仅保存 Key");
  };
  return {
    getItem: (key) => (key === names.credentials ? text : null),
    async setItem(key, value) {
      only(key);
      await invoke("vault_write", { text: value });
      text = value;
    },
    async removeItem(key) {
      only(key);
      await invoke("vault_clear");
      text = null;
    },
  };
}

export async function loadKeychainStore(): Promise<{ store: CredentialStore; discarded: boolean }> {
  const { invoke } = await import("@tauri-apps/api/core");
  const loaded = await invoke<{ text: string | null; discarded: boolean }>("vault_read");
  return { store: createKeychainStore(invoke, loaded.text), discarded: loaded.discarded };
}
