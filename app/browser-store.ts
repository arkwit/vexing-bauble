"use client";

// Small things kept in this browser (localStorage): the print list and its
// settings. Pages read them with useStored, which follows changes made on
// other pages and in other tabs. Without storage (a private window, blocked
// site data, full), they last until the page is reloaded.
import { useSyncExternalStore } from "react";

const CHANGED = "vexing-bauble:stored";
/** Values that could not be stored, for keys whose storage failed. */
const fallback = new Map<string, string>();

function read(key: string) {
  if (fallback.has(key)) {
    return fallback.get(key) ?? null;
  }
  // Read every time: another tab may have written since. Strings compare by
  // value, so an unchanged value does not render anew.
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function subscribe(key: string, onChange: () => void) {
  const fromOtherTab = (event: StorageEvent) => {
    if (event.key === key || event.key === null) {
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
  try {
    window.localStorage.setItem(key, value);
    fallback.delete(key);
  } catch {
    // Kept in memory only, until the page is reloaded.
    fallback.set(key, value);
  }
  window.dispatchEvent(new Event(CHANGED));
}
