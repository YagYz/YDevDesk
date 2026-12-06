import { monaco } from "./monacoSetup.ts";

/**
 * Dosya başına Monaco modeli: sekme gizlenip gösterilse de kirli içerik korunur.
 * Model yalnızca panel kapanınca (`disposeModel`) yok edilir.
 */
const models = new Map<string, monaco.editor.ITextModel>();
const meta = new Map<string, { mtime: number; savedVersion: number }>();

export function modelKey(root: string, rel: string): string {
  return `${root}::${rel}`;
}

export function getModel(key: string, content: string, language: string): monaco.editor.ITextModel {
  const existing = models.get(key);
  if (existing && !existing.isDisposed()) return existing;
  // Dil servisleri (TS vb.) gerçek yolu görsün diye `file` URI'si: <root>/<rel>
  const uri = monaco.Uri.file(key.replace("::", "/"));
  const stale = monaco.editor.getModel(uri);
  if (stale) stale.dispose();
  const model = monaco.editor.createModel(content, language, uri);
  models.set(key, model);
  return model;
}

export function hasModel(key: string): boolean {
  const m = models.get(key);
  return !!m && !m.isDisposed();
}

export function getMeta(key: string) {
  return meta.get(key);
}

export function setMeta(key: string, v: { mtime: number; savedVersion: number }) {
  meta.set(key, v);
}

export function disposeModel(key: string): void {
  models.get(key)?.dispose();
  models.delete(key);
  meta.delete(key);
}
