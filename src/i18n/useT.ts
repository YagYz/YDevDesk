import { useCallback } from "react";
import { useSettings } from "../context/SettingsContext";
import { detectLang, translate, type Lang, type TKey } from "./index.ts";

export type TFn = (key: TKey, vars?: Record<string, string | number>) => string;

/** Seçili dil: ayardaki `language`, yoksa sistem dili (tr değilse en). */
export function currentLang(language: Lang | undefined): Lang {
  return language ?? detectLang(typeof navigator === "undefined" ? undefined : navigator.language);
}

export function useLang(): Lang {
  const { settings } = useSettings();
  return currentLang(settings.language);
}

export function useT(): TFn {
  const lang = useLang();
  return useCallback<TFn>((key, vars) => translate(lang, key, vars), [lang]);
}
