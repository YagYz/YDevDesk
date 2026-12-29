import { Menu, MenuItem as NativeItem, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu";
import type { TFn } from "../i18n/useT";
import type { CommandRegistry } from "./commands";
import type { MenuGroup, MenuItem, NativeRole } from "./model";
import { toTauriAccel } from "./accelerator";

type NativeEntry = NativeItem | PredefinedMenuItem | Submenu;

const ROLE_TO_PREDEFINED: Record<NativeRole, "Undo" | "Redo" | "Cut" | "Copy" | "Paste" | "SelectAll"> = {
  undo: "Undo",
  redo: "Redo",
  cut: "Cut",
  copy: "Copy",
  paste: "Paste",
  selectAll: "SelectAll",
};

let current: Menu | null = null;
let installSeq = 0;

async function buildItem(it: MenuItem, registry: CommandRegistry, t: TFn): Promise<NativeEntry> {
  if (it.separator) return PredefinedMenuItem.new({ item: "Separator" });
  const text = it.labelKey ? t(it.labelKey) : (it.label ?? "");
  // Düzenleme komutları ve Çıkış için sistemin kendi davranışı: input alanlarında Cmd+C/V çalışması şart.
  if (it.native) return PredefinedMenuItem.new({ item: ROLE_TO_PREDEFINED[it.native], text });
  if (it.command === "app.quit") return PredefinedMenuItem.new({ item: "Quit", text });
  if (it.submenu) {
    const items = await Promise.all(it.submenu.map((s) => buildItem(s, registry, t)));
    return Submenu.new({ text, items });
  }
  const command = it.command;
  const options = {
    id: it.id,
    text,
    enabled: !!command && registry.isEnabled(command),
    accelerator: it.accelerator && !it.displayOnly ? toTauriAccel(it.accelerator) : undefined,
    action: () => {
      if (command) void registry.run(command);
    },
  };
  // Sistem menüsünün tanımadığı bir tuş seçilmişse öğe kısayolsuz kurulur; yoksa bütün menü kurulamazdı
  return NativeItem.new(options).catch(() => NativeItem.new({ ...options, accelerator: undefined }));
}

/**
 * Menü modelinden macOS sistem menüsünü kurar ve uygulama menüsü olarak atar.
 * Çağrılar art arda gelirse yalnızca sonuncu geçerli olur; önceki menü kapatılır.
 */
export async function installNativeMenu(groups: MenuGroup[], registry: CommandRegistry, t: TFn): Promise<void> {
  const seq = ++installSeq;
  const submenus = await Promise.all(
    groups.map(async (g) => {
      const items = await Promise.all(g.items.map((it) => buildItem(it, registry, t)));
      return Submenu.new({ text: t(g.labelKey), items });
    }),
  );
  if (seq !== installSeq) return;
  const menu = await Menu.new({ items: submenus });
  if (seq !== installSeq) {
    await menu.close();
    return;
  }
  const previous = await menu.setAsAppMenu();
  if (previous && previous !== current) await previous.close().catch(() => {});
  if (current) await current.close().catch(() => {});
  current = menu;
}
