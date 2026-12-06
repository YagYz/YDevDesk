/**
 * Açık editör panellerinin (Monaco'dan bağımsız, hafif) kayıt defteri.
 * Menü komutları (Kaydet/Tümünü kaydet/Sekmeyi kapat) ve sekme başlığı buradan çalışır.
 */
export type EditorHandle = {
  /** Kaydeder; kullanıcı iptal ederse veya hata olursa false. */
  save: () => Promise<boolean>;
  isDirty: () => boolean;
  /** Kirliyse onay sorar, sonra paneli kapatır. */
  requestClose: () => void;
};

const handles = new Map<string, EditorHandle>();
const modelDisposers = new Map<string, () => void>();

export function registerEditor(panelId: string, h: EditorHandle): () => void {
  handles.set(panelId, h);
  return () => {
    if (handles.get(panelId) === h) handles.delete(panelId);
  };
}

export function getEditor(panelId: string): EditorHandle | undefined {
  return handles.get(panelId);
}

export function allEditors(): [string, EditorHandle][] {
  return [...handles.entries()];
}

/** Model panel kapanana kadar (sekme gizlenip gösterilse de) yaşar; kapanışta Workspace çağırır. */
export function registerModelDisposer(panelId: string, fn: () => void) {
  modelDisposers.set(panelId, fn);
}

export function panelRemoved(panelId: string) {
  handles.delete(panelId);
  const d = modelDisposers.get(panelId);
  modelDisposers.delete(panelId);
  d?.();
}
