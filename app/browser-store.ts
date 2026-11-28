"use client";

// Small things kept in this browser (localStorage): the print list and its
// settings. Pages read them with useStored, which follows changes made on
// other pages and in other tabs. Without storage (a private window, blocked
// site data), they last until the page is reloaded.
import { useSyncExternalStore } from "react";

const CHANGED = "vexing-bauble:stored";
const memory = new Map<string, string | null>();

function read(key: string) {
  if (!memory.has(key)) {
    try {
      memory.set(key, window.localStorage.getItem(key));
    } catch {
      memory.set(key, null);
    }
  }
  return memory.get(key) ?? null;
}

function subscribe(key: string, onChange: () => void) {
  const fromOtherTab = (event: StorageEvent) => {
    if (event.key === key || event.key === null) {
      memory.delete(key);
      onChange();
    }
  };
  window.addEventListener("storage", fromOtherTab);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", fromOtherTab);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** The stored text now, outside of rendering (e.g. in an event handler). */
export function readStored(key: string) {
  return read(key);
}

/** The stored text, or null: none yet, or rendering on the server. */
export function useStored(key: string) {
  return useSyncExternalStore(
    (onChange) => subscribe(key, onChange),
    () => read(key),
    () => null
  );
}

export function store(key: string, value: string) {
  memory.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Kept in memory only.
  }
  window.dispatchEvent(new Event(CHANGED));
}
