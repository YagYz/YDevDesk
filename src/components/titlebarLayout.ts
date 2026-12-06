/** Sol sütunun içeriği: tam menü, tek `☰` düğmesi, ya da `☰` + yalnızca simgeli "Yeni oturum". */
export type LeftMode = "full" | "hamburger" | "compactSession";

export type LeftWidths = {
  /** Sol sütuna ayrılabilen genişlik (px): pencere yarısı − orta kutunun yarısı − boşluklar. */
  available: number;
  logo: number;
  menus: number;
  hamburger: number;
  session: number;
  sessionIcon: number;
};

export function chooseLeftMode(w: LeftWidths): LeftMode {
  if (w.logo + w.menus + w.session <= w.available) return "full";
  if (w.logo + w.hamburger + w.session <= w.available) return "hamburger";
  return "compactSession";
}

/** Menü yazılarının tahmini toplam genişliği (px); ölçmeden karar vermek için. */
export function estimateMenusWidth(labels: string[]): number {
  return labels.reduce((sum, l) => sum + l.length * 6.5 + 20, 0);
}
