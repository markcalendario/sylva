import { LAYOUT_KEYS, type LayoutKey } from "sylva-shared";

/**
 * The workspace layout lives on the server, so localhost, sylva.local and a
 * phone on the same Wi-Fi all open the same workspace. Each browser keeps a
 * copy in localStorage, which is what the store reads synchronously on start.
 *
 * `loadSharedLayout` runs before the store exists: whatever the server has
 * replaces the local copy, and anything only this browser has is sent up — the
 * first browser to open Sylva after the layout moved server-side brings its
 * arrangement along instead of losing it.
 */
const storageKey = (key: LayoutKey) => `sylva.${key}`;

export async function loadSharedLayout(): Promise<void> {
  let remote: Record<string, unknown>;
  try {
    const res = await fetch("/api/layout");
    if (!res.ok) return;
    remote = (await res.json()) as Record<string, unknown>;
  } catch {
    // Server unreachable: start from this browser's copy, as before.
    return;
  }
  for (const key of LAYOUT_KEYS) {
    try {
      if (key in remote) {
        localStorage.setItem(storageKey(key), JSON.stringify(remote[key]));
      } else {
        const local = localStorage.getItem(storageKey(key));
        if (local !== null) send(key, local);
      }
    } catch {
      // Private mode or a full quota; this key just starts fresh.
    }
  }
}

const pending = new Map<LayoutKey, ReturnType<typeof setTimeout>>();

/**
 * Keep a layout key in the browser and on the server. The server write waits
 * a moment, because the pane is saved on every click and only the last of a
 * burst matters.
 */
export function saveLayout(key: LayoutKey, value: unknown): void {
  const json = JSON.stringify(value);
  try {
    localStorage.setItem(storageKey(key), json);
  } catch {
    // Private mode or a full quota; the server copy still holds it.
  }
  clearTimeout(pending.get(key));
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key);
      send(key, json);
    }, 300),
  );
}

function send(key: LayoutKey, json: string): void {
  void fetch(`/api/layout/${key}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: json,
  }).catch(() => {
    // Offline for a moment; the next change sends the whole value again.
  });
}
