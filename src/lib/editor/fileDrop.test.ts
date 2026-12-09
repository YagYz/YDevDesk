// Çalıştırma: node --test src/lib/editor/fileDrop.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileUriToPath, pathsFromUriList, splitPath } from "./fileDrop.ts";

test("fileUriToPath", () => {
  assert.equal(fileUriToPath("file:///home/a%20b/x.txt"), "/home/a b/x.txt");
  assert.equal(fileUriToPath("file:///C:/Users/x/a.py"), "C:/Users/x/a.py");
  assert.equal(fileUriToPath("https://x.com/a"), null);
});

test("pathsFromUriList", () => {
  assert.deepEqual(pathsFromUriList("# c\r\nfile:///a/b.txt\r\nfile:///a/c%C3%A7.txt\n"), ["/a/b.txt", "/a/cç.txt"]);
  assert.deepEqual(pathsFromUriList("just text"), []);
});

test("splitPath", () => {
  assert.deepEqual(splitPath("/home/u/x.ts"), { root: "/home/u", rel: "x.ts" });
  assert.deepEqual(splitPath("/x.ts"), { root: "/", rel: "x.ts" });
  assert.deepEqual(splitPath("C:\\a\\b.ts"), { root: "C:\\a", rel: "b.ts" });
  assert.equal(splitPath("noslash"), null);
});
