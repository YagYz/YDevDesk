// Çalıştırma: node --test src/menu/keybindings.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { accelFromEvent, applyKeybindings, checkAccel, findBinding, normalizeKeybindings, scopedBindings, shortcutDefs } from "./keybindings.ts";
import { buildMenuGroups } from "./builtin.ts";
import { dicts } from "../i18n/index.ts";

const ev = (key: string, mods = "") => ({
  key, ctrlKey: mods.includes("c"), shiftKey: mods.includes("s"), altKey: mods.includes("a"), metaKey: mods.includes("m"),
});
const menu = (isMac: boolean) => buildMenuGroups({ isMac, modules: [], presets: [], workspaces: [], recentFolders: [] });
const accelIn = (groups: ReturnType<typeof menu>, id: string) => groups.flatMap((g) => g.items).find((i) => i.id === id)?.accelerator;

test("ayar yokken menüdeki kısayollar değişmez", () => {
  for (const isMac of [false, true]) assert.deepEqual(applyKeybindings(menu(isMac), {}, isMac), menu(isMac).map((g) => ({ ...g, items: g.items.map((i) => (i.submenu ? { ...i } : shortcutDefs(isMac).some((d) => d.id === i.command) ? { ...i, accelerator: i.accelerator } : i)) })));
});

test("varsayılan kısayollar çakışmaz ve kendileri atanabilir", () => {
  for (const isMac of [false, true])
    for (const d of shortcutDefs(isMac)) if (d.accel) assert.equal(checkAccel(d.id, d.accel, {}, isMac), null, d.id);
});

test("kullanıcı seçimi menüye yansır, boş değer kısayolu kaldırır", () => {
  const g = applyKeybindings(menu(false), { "file.save": "CmdOrCtrl+Alt+S", "file.openFolder": "" }, false);
  assert.equal(accelIn(g, "file.save"), "CmdOrCtrl+Alt+S");
  assert.equal(accelIn(g, "file.openFolder"), undefined);
});

test("yakınlaştırma TR (Shift+4), US (=) ve sayısal tuş takımında çalışır", () => {
  const b = scopedBindings({}, false);
  for (const e of [ev("+", "cs"), ev("=", "c"), ev("+", "c")]) assert.equal(findBinding(b, e, true)?.command, "terminal.zoomIn");
  assert.equal(findBinding(b, ev("-", "c"), true)?.command, "terminal.zoomOut");
  assert.equal(findBinding(b, ev("0", "c"), false)?.command, "terminal.zoomReset");
});

test("terminal kopyalama yalnızca terminalde", () => {
  const b = scopedBindings({}, false);
  assert.equal(findBinding(b, ev("C", "cs"), true)?.command, "terminal.copy");
  assert.equal(findBinding(b, ev("C", "cs"), false), undefined);
});

test("Ctrl+Tab ve Ctrl+Shift+Tab ayrılır", () => {
  const b = scopedBindings({}, false);
  assert.equal(findBinding(b, ev("Tab", "c"), true)?.command, "panel.next");
  assert.equal(findBinding(b, ev("Tab", "cs"), true)?.command, "panel.prev");
});

test("WebKitGTK'da adı tanınmayan Shift+Tab fiziksel tuştan bulunur", () => {
  const e = { ...ev("Unidentified", "cs"), code: "Tab" };
  assert.equal(findBinding(scopedBindings({}, false), e, true)?.command, "panel.prev");
  assert.equal(accelFromEvent(e, false), "CmdOrCtrl+Shift+Tab");
});

test("basılan tuş kayıt biçimine çevrilir", () => {
  assert.equal(accelFromEvent(ev("Control", "c"), false), null);
  assert.equal(accelFromEvent(ev("k", "c"), false), "CmdOrCtrl+K");
  assert.equal(accelFromEvent(ev("K", "ms"), true), "CmdOrCtrl+Shift+K");
  assert.equal(accelFromEvent(ev("+", "cs"), false), "CmdOrCtrl++");
  assert.equal(accelFromEvent(ev("F6"), false), "F6");
});

test("çakışma, ayrılmış ve değiştiricisiz tuşlar reddedilir", () => {
  const c = checkAccel("file.newFile", "CmdOrCtrl+O", {}, false);
  assert.ok(c?.kind === "conflict" && c.def.id === "file.openFolder");
  assert.equal(checkAccel("file.newFile", "CmdOrCtrl+O", { "file.openFolder": "" }, false), null);
  assert.equal(checkAccel("file.newFile", "CmdOrCtrl+C", {}, false)?.kind, "reserved");
  assert.equal(checkAccel("file.newFile", "K", {}, false)?.kind, "modifier");
  assert.equal(checkAccel("view.palette", "CmdOrCtrl+R", {}, false)?.kind, "shell");
  assert.equal(checkAccel("view.palette", "CmdOrCtrl+K", {}, true), null);
  assert.equal(checkAccel("view.palette", "F6", {}, false), null);
});

test("bozuk kayıt temizlenir", () => {
  assert.deepEqual(normalizeKeybindings(null), {});
  assert.deepEqual(normalizeKeybindings(["a"]), {});
  assert.deepEqual(normalizeKeybindings({ a: "F6", b: 3 }), { a: "F6" });
});

test("etiketler iki dilde de var", () => {
  for (const d of shortcutDefs(false)) assert.ok(d.labelKey in dicts.tr && d.labelKey in dicts.en, d.labelKey);
});
