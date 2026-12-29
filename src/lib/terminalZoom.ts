/** Terminal yakınlaştırması: temadaki yazı boyutuna eklenen piksel farkı. Cihaza özeldir (localStorage), senkronize edilmez. */
const KEY = "ydesk_term_zoom";

export const MIN_FONT = 6;
export const MAX_FONT = 48;
/** Bir adım için gereken tekerlek mesafesi; dokunmatik yüzeyin küçük deltaları birikince adım sayılır. */
const WHEEL_STEP_PX = 30;

/** `base + zoom` sınırların dışına taşmayacak şekilde yeni farkı döndürür (sınırda birikme olmaz). */
export function stepZoom(base: number, zoom: number, step: number): number {
  return Math.min(MAX_FONT, Math.max(MIN_FONT, base + zoom + step)) - base;
}

export function effectiveFont(base: number, zoom: number): number {
  return base + stepZoom(base, zoom, 0);
}

/** Tekerlek olaylarını adımlara çevirir: +1 büyüt, -1 küçült, 0 henüz yeterli hareket yok. */
export function createWheelStepper(): (deltaY: number, deltaMode: number) => -1 | 0 | 1 {
  let acc = 0;
  return (deltaY, deltaMode) => {
    const px = deltaMode === 0 ? deltaY : deltaY * 16;
    if (Math.sign(px) !== Math.sign(acc)) acc = 0;
    acc += px;
    if (Math.abs(acc) < WHEEL_STEP_PX) return 0;
    const dir = acc < 0 ? 1 : -1;
    acc = 0;
    return dir;
  };
}

export function loadZoom(): number {
  try {
    const n = Number(localStorage.getItem(KEY));
    return Number.isFinite(n) ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

export function saveZoom(zoom: number): void {
  try {
    if (zoom === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(zoom));
  } catch {
    /* localStorage erişilemez: yakınlaştırma yalnızca bu oturumda geçerli */
  }
}
