import { useCallback, useEffect, useState } from 'react';

const PREFIX = 'atlas.';

export function readStored<T>(key: string, defaults: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return defaults;
    const v = JSON.parse(raw) as unknown;
    if (defaults && typeof defaults === 'object' && !Array.isArray(defaults) && v && typeof v === 'object' && !Array.isArray(v)) return { ...defaults, ...(v as object) } as T;
    return v as T;
  } catch {
    return defaults;
  }
}

export function writeStored<T>(key: string, value: T) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage full or blocked (private mode): state stays in memory for this session.
  }
}

/** State persisted in localStorage (scenario params, presets, research workspace). Syncs across tabs. */
export function usePersistentState<T>(key: string, defaults: T): [T, (next: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readStored(key, defaults));
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PREFIX + key) setValue(readStored(key, defaults));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback(
    (next: T | ((prev: T) => T)) =>
      setValue((prev) => {
        const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        writeStored(key, v);
        return v;
      }),
    [key],
  );
  return [value, set];
}
