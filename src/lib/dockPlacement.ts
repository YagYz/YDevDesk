export type GroupRect = { id: string; left: number; top: number; right: number; bottom: number };

/**
 * Yeni modülün sekme olarak ekleneceği grubu seçer: terminal grubunun sağında kalan modül
 * gruplarından en geniş alanlı olan (eşitlikte en üstteki). Sağda modül grubu yoksa null.
 */
export function pickRightModuleGroup(candidates: GroupRect[], terminalRight: number): string | null {
  const right = candidates.filter((g) => g.right > g.left && g.bottom > g.top && g.left >= terminalRight - 2);
  if (right.length === 0) return null;
  const area = (g: GroupRect) => (g.right - g.left) * (g.bottom - g.top);
  right.sort((a, b) => area(b) - area(a) || a.top - b.top);
  return right[0].id;
}
