import { useSyncExternalStore } from 'react';

let active = false;
const listeners = new Set<() => void>();

export function setImportActivity(value: boolean) {
  if (active === value) return;
  active = value;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useImportActivity() {
  return useSyncExternalStore(subscribe, () => active, () => false);
}
