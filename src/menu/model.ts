import type { TKey } from "../i18n/index.ts";

export type NativeRole = "copy" | "cut" | "paste" | "selectAll" | "undo" | "redo";

export type MenuItem = {
  id: string;
  /** Statik, çevrilebilir etiket. */
  labelKey?: TKey;
  /** Dinamik etiket (modül adı, klasör yolu…); `labelKey` yoksa kullanılır. */
  label?: string;
  command?: string;
  /** `CmdOrCtrl+Shift+S` biçimi. */
  accelerator?: string;
  submenu?: MenuItem[];
  separator?: boolean;
  /** Eklenti katkıları için yerleştirme ipucu (ilk sürümde yalnızca model desteği). */
  group?: string;
  order?: number;
  /** Tarayıcının/editörün kendi işlediği düzenleme komutu; genel kısayol dinleyicisi bunu yakalamaz. */
  native?: NativeRole;
  /** Kısayol yalnızca gösterilir; genel dinleyici yakalamaz (Ctrl+Shift+P, editörün kendi Bul/Değiştir'i, işletim sistemi kısayolları). */
  displayOnly?: boolean;
};

export type MenuGroup = { id: string; labelKey: TKey; order: number; items: MenuItem[] };

/** Menüdeki tüm komut kimlikleri (alt menüler dahil). */
export function collectCommands(groups: MenuGroup[]): string[] {
  const out: string[] = [];
  const walk = (items: MenuItem[]) => {
    for (const it of items) {
      if (it.command) out.push(it.command);
      if (it.submenu) walk(it.submenu);
    }
  };
  for (const g of groups) walk(g.items);
  return out;
}

/** Eklenti katkılarını `order`'a göre ilgili gruba yerleştirir (JS API aşaması için hazır; şimdilik çağıran yok). */
export function mergeContributions(groups: MenuGroup[], extra: { menu: string; item: MenuItem }[]): MenuGroup[] {
  return groups.map((g) => {
    const add = extra.filter((x) => x.menu === g.id).map((x) => x.item);
    if (add.length === 0) return g;
    const items = [...g.items];
    for (const it of add) {
      const order = it.order ?? Number.MAX_SAFE_INTEGER;
      const idx = items.findIndex((x) => (x.order ?? Number.MAX_SAFE_INTEGER) > order && x.order !== undefined);
      if (idx === -1) items.push(it);
      else items.splice(idx, 0, it);
    }
    return { ...g, items };
  });
}
