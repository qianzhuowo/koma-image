import { names } from "../storage/names.ts";

/**
 * Desktop-only list of hosts whose self-signed or otherwise invalid TLS certificates are accepted.
 * The trust belongs to the host (`hostname[:port]`), is opt-in per site and never enters backups.
 */
export type TrustStore = Pick<Storage, "getItem" | "setItem">;

export function trustedHosts(storage: TrustStore): Set<string> {
  try {
    const value: unknown = JSON.parse(storage.getItem(names.desktopTrustedHosts) || "[]");
    return new Set(Array.isArray(value) ? value.filter((h): h is string => typeof h === "string") : []);
  } catch {
    return new Set();
  }
}

export function hostOf(url: string | URL): string {
  return new URL(url).host.toLowerCase();
}

export function setHostTrusted(storage: TrustStore, host: string, trusted: boolean): void {
  const hosts = trustedHosts(storage);
  if (trusted) hosts.add(host.toLowerCase());
  else hosts.delete(host.toLowerCase());
  storage.setItem(names.desktopTrustedHosts, JSON.stringify([...hosts].sort()));
}
