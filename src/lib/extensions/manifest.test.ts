import test from "node:test";
import assert from "node:assert/strict";
import { isSafeRelPath, parseContributes } from "./manifest.ts";

test("geçerli contributes ayrıştırılır", () => {
  const { value, errors } = parseContributes({
    languages: [{ id: "sample", aliases: ["Sample"], extensions: [".sample"], configuration: "./lang.json" }],
    grammars: [{ language: "sample", scopeName: "source.sample", path: "./sample.tmLanguage.json" }],
    snippets: [{ language: "sample", path: "./snippets.json" }],
    themes: [{ label: "Koyu", uiTheme: "vs-dark", path: "./theme.json" }],
  });
  assert.deepEqual(errors, []);
  assert.equal(value.languages[0].id, "sample");
  assert.deepEqual(value.languages[0].extensions, [".sample"]);
  assert.equal(value.grammars[0].scopeName, "source.sample");
  assert.equal(value.snippets[0].path, "./snippets.json");
  assert.equal(value.themes[0].uiTheme, "vs-dark");
});

test("bilinmeyen alanlar sessizce yok sayılır", () => {
  const { value, errors } = parseContributes({
    languageServer: { command: "x" },
    commands: [{ command: "a" }],
    menus: {},
    keybindings: [],
    languages: [{ id: "a" }],
  });
  assert.deepEqual(errors, []);
  assert.equal(value.languages.length, 1);
  assert.equal("languageServer" in value, false);
});

test("languages dizi değilse hata, boş liste", () => {
  const { value, errors } = parseContributes({ languages: "yanlış" });
  assert.deepEqual(value.languages, []);
  assert.ok(errors.length > 0);
});

test("../ ile çıkan grammar yolu atlanır ve hata yazılır", () => {
  const { value, errors } = parseContributes({
    grammars: [{ language: "x", scopeName: "source.x", path: "../../etc/passwd" }],
    themes: [{ label: "T", uiTheme: "vs", path: "/etc/passwd" }],
    snippets: [{ language: "x", path: "a/../../b" }],
  });
  assert.deepEqual(value.grammars, []);
  assert.deepEqual(value.themes, []);
  assert.deepEqual(value.snippets, []);
  assert.equal(errors.length, 3);
});

test("yanlış tipli girdiler atlanır, geçerli olanlar kalır", () => {
  const { value, errors } = parseContributes({
    languages: [{ id: 5 }, null, { id: "ok", extensions: [".ok", 3] }],
  });
  assert.equal(value.languages.length, 1);
  assert.equal(value.languages[0].id, "ok");
  assert.deepEqual(value.languages[0].extensions, [".ok"]);
  assert.ok(errors.length >= 2);
});

test("null / tuhaf girdi throw etmez", () => {
  for (const raw of [null, undefined, 5, "x", [], { languages: null }]) {
    const { value } = parseContributes(raw);
    assert.deepEqual(value, { languages: [], grammars: [], snippets: [], themes: [] });
  }
});

test("isSafeRelPath", () => {
  assert.equal(isSafeRelPath("./a.json"), true);
  assert.equal(isSafeRelPath("a/b.json"), true);
  assert.equal(isSafeRelPath("../a"), false);
  assert.equal(isSafeRelPath("/a"), false);
  assert.equal(isSafeRelPath("a/../../b"), false);
  assert.equal(isSafeRelPath("a\\b"), false);
  assert.equal(isSafeRelPath("C:\\x"), false);
  assert.equal(isSafeRelPath(""), false);
});
