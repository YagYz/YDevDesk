import { useSyncExternalStore } from "react";

/** Editör teması seçimi (null = uygulama temasından türetilen varsayılan). Monaco'dan bağımsız hafif depo. */
const KEY = "ydesk.editor.theme";

function read(): string | null {
  try {
    return localStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}

let choice: string | null = read();
const known = new Set<string>();
const subs = new Set<() => void>();

export function getEditorThemeChoice(): string | null {
  return choice;
}

export function setEditorThemeChoice(name: string | null) {
  choice = name;
  try {
    if (name) localStorage.setItem(KEY, name);
    else localStorage.removeItem(KEY);
  } catch {
    /* sessiz */
  }
  subs.forEach((f) => f());
}

/** Eklentilerin Monaco'ya tanıttığı tema adları. */
export function registerKnownThemes(names: string[]) {
  names.forEach((n) => known.add(n));
  subs.forEach((f) => f());
}

export function isKnownTheme(name: string): boolean {
  return known.has(name);
}

export function listKnownThemes(): string[] {
  return [...known];
}

export function subscribeEditorTheme(fn: () => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function useEditorThemeChoice(): string | null {
  return useSyncExternalStore(subscribeEditorTheme, getEditorThemeChoice, getEditorThemeChoice);
}
