/**
 * "Dosyayı şu satırda aç" isteği (Sorunlar paneli, tanıma git). Editör paneli henüz oluşmamış olabileceğinden
 * istek bir süre bekletilir; panel kurulunca `consumeReveal` ile alır, açıksa olayı dinler.
 */
export const REVEAL_EVENT = "ydesk:reveal";

export type RevealRequest = { file: string; line: number; column: number };

const pending = new Map<string, RevealRequest & { at: number }>();
const TTL_MS = 10_000;
const norm = (p: string) => p.replace(/\\/g, "/");

export function installRevealListener(): () => void {
  const onReveal = (e: Event) => {
    const d = (e as CustomEvent<RevealRequest>).detail;
    if (d?.file) pending.set(norm(d.file), { ...d, at: Date.now() });
  };
  window.addEventListener(REVEAL_EVENT, onReveal, true);
  return () => window.removeEventListener(REVEAL_EVENT, onReveal, true);
}

export function requestReveal(r: RevealRequest) {
  window.dispatchEvent(new CustomEvent<RevealRequest>(REVEAL_EVENT, { detail: r }));
}

/** Bekleyen istek varsa (ve bayatlamadıysa) alır ve siler. */
export function consumeReveal(file: string): RevealRequest | null {
  const key = norm(file);
  const r = pending.get(key);
  pending.delete(key);
  return r && Date.now() - r.at <= TTL_MS ? r : null;
}

export function sameFile(a: string, b: string): boolean {
  return norm(a) === norm(b);
}
