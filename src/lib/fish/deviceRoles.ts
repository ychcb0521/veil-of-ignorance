import { useSyncExternalStore } from 'react';

type Role = 'capture' | 'trade';
const eventName = 'veil-fish-device-role';
const key = (owner: string, role: Role) => `veil.device-role.v1:${owner}:${role}`;

// An absent setting preserves single-computer operation. A positive timestamp is
// the last explicit enable; signals caught while disabled cannot start a new trade.
export function deviceRole(owner: string | null | undefined, role: Role): number {
  if (!owner) return 0;
  try {
    const value = localStorage.getItem(key(owner,role));
    if (value === null) return 0;
    const at = Number(value);
    return Number.isSafeInteger(at) && at > 0 ? at : -1;
  } catch { return -1; }
}

function subscribe(update: () => void) {
  window.addEventListener(eventName,update);
  window.addEventListener('storage',update);
  return () => {
    window.removeEventListener(eventName,update);
    window.removeEventListener('storage',update);
  };
}

export function useFishDeviceRole(owner: string | null | undefined, role: Role) {
  const since = useSyncExternalStore(subscribe,() => deviceRole(owner,role));
  const setEnabled = (enabled: boolean) => {
    if (!owner) return;
    localStorage.setItem(key(owner,role),String(enabled ? Date.now() : -1));
    window.dispatchEvent(new Event(eventName));
  };
  return {enabled:since >= 0,since,setEnabled};
}
