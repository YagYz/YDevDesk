// Çalıştırma: node --test src/menu/model.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMenuGroups, type MenuBuildContext } from "./builtin.ts";
import { collectCommands, mergeContributions, type MenuItem } from "./model.ts";
import { CommandRegistry } from "./commands.ts";
import { dicts } from "../i18n/index.ts";

const ctx = (o: Partial<MenuBuildContext> = {}): MenuBuildContext => ({
  modules: [{ id: "git", title: "Git", open: false }],
  presets: [
    { id: "claude", title: "Claude Code", bypass: true },
    { id: "shell", title: "Shell", bypass: false },
  ],
  workspaces: [],
  recentFolders: [],
  isMac: false,
  ...o,
});

function allIds(items: MenuItem[]): string[] {
  return items.flatMap((i) => [i.id, ...(i.submenu ? allIds(i.submenu) : [])]);
}

test("grup sırası Win/Linux'ta file, edit, view, session, help", () => {
  assert.deepEqual(buildMenuGroups(ctx()).map((g) => g.id), ["file", "edit", "view", "session", "help"]);
});

test("Mac'te uygulama menüsü başa gelir", () => {
  assert.deepEqual(buildMenuGroups(ctx({ isMac: true })).map((g) => g.id), ["app", "file", "edit", "view", "session", "help"]);
});

test("dinamik komutlar üretilir", () => {
  const cmds = collectCommands(buildMenuGroups(ctx()));
  assert.ok(cmds.includes("session.new:claude"));
  assert.ok(cmds.includes("session.newBypass:claude"));
  assert.ok(!cmds.includes("session.newBypass:shell"));
  assert.ok(cmds.includes("view.module:git"));
});

test("öğe kimlikleri benzersiz", () => {
  for (const isMac of [false, true]) {
    const ids = buildMenuGroups(ctx({ isMac, recentFolders: ["/a", "/b"], workspaces: [{ id: "w", name: "W" }] })).flatMap((g) => allIds(g.items));
    assert.equal(new Set(ids).size, ids.length);
  }
});

test("son açılan klasör yoksa tek, komutsuz yer tutucu öğe", () => {
  const file = buildMenuGroups(ctx()).find((g) => g.id === "file")!;
  const recent = file.items.find((i) => i.id === "file.recent")!;
  assert.equal(recent.submenu!.length, 1);
  assert.equal(recent.submenu![0].command, undefined);
});

test("Mac'te Ayarlar ve Çıkış yalnızca uygulama menüsünde", () => {
  const groups = buildMenuGroups(ctx({ isMac: true }));
  assert.ok(collectCommands([groups.find((g) => g.id === "app")!]).includes("app.settings"));
  assert.ok(!collectCommands([groups.find((g) => g.id === "file")!]).includes("app.settings"));
  const win = buildMenuGroups(ctx());
  assert.ok(collectCommands([win.find((g) => g.id === "file")!]).includes("app.settings"));
});

test("her etiket anahtarı iki sözlükte de var", () => {
  const keys = new Set<string>();
  const walk = (items: MenuItem[]) => items.forEach((i) => { if (i.labelKey) keys.add(i.labelKey); if (i.submenu) walk(i.submenu); });
  for (const isMac of [false, true]) for (const g of buildMenuGroups(ctx({ isMac }))) { keys.add(g.labelKey); walk(g.items); }
  for (const k of keys) {
    assert.ok(k in dicts.tr, `tr eksik: ${k}`);
    assert.ok(k in dicts.en, `en eksik: ${k}`);
  }
});

test("mergeContributions öğeyi order'a göre yerleştirir", () => {
  const groups = buildMenuGroups(ctx());
  const merged = mergeContributions(groups, [{ menu: "session", item: { id: "x", label: "X", command: "x", order: 5 } }]);
  const session = merged.find((g) => g.id === "session")!;
  assert.ok(session.items.some((i) => i.id === "x"));
  assert.equal(mergeContributions(groups, [])[0], groups[0]);
});

test("CommandRegistry kayıtlı olmayan komutu devre dışı sayar", async () => {
  const r = new CommandRegistry();
  let n = 0;
  r.register("a", () => { n++; });
  r.register("b", () => { n++; }, () => false);
  assert.equal(r.isEnabled("a"), true);
  assert.equal(r.isEnabled("b"), false);
  assert.equal(r.isEnabled("zzz"), false);
  await r.run("a"); await r.run("b"); await r.run("zzz");
  assert.equal(n, 1);
});
