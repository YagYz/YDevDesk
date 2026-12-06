/** Explorer'daki dosya işlemlerini açık editör panellerine duyuran hafif olay yolu. */
export type FileEvent =
  | { type: "renamed"; root: string; from: string; to: string }
  | { type: "deleted"; root: string; rel: string };

const subs = new Set<(e: FileEvent) => void>();

export function emitFileEvent(e: FileEvent) {
  subs.forEach((f) => f(e));
}

export function subscribeFileEvents(fn: (e: FileEvent) => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}
