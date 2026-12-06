import { useSyncExternalStore } from "react";

const KEY = "ydesk.explorer.root";

function read(): string | null {
  try {
    return localStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}

let root: string | null = read();
let pendingNewFile = false;
const rootSubs = new Set<() => void>();
const newFileSubs = new Set<() => void>();

export function getExplorerRoot(): string | null {
  return root;
}

export function setExplorerRoot(next: string | null) {
  root = next;
  try {
    if (next) localStorage.setItem(KEY, next);
    else localStorage.removeItem(KEY);
  } catch {
    /* depolama yoksa yalnızca bellekte */
  }
  rootSubs.forEach((f) => f());
}

function subscribeRoot(fn: () => void) {
  rootSubs.add(fn);
  return () => {
    rootSubs.delete(fn);
  };
}

export function useExplorerRoot(): string | null {
  return useSyncExternalStore(subscribeRoot, getExplorerRoot, getExplorerRoot);
}

/** Menüden "Yeni dosya": Explorer henüz açık değilse istek bekletilir, panel bağlanınca tüketir. */
export function requestNewFile() {
  pendingNewFile = true;
  newFileSubs.forEach((f) => f());
}

export function consumeNewFileRequest(): boolean {
  const v = pendingNewFile;
  pendingNewFile = false;
  return v;
}

export function subscribeNewFile(fn: () => void) {
  newFileSubs.add(fn);
  return () => {
    newFileSubs.delete(fn);
  };
}
