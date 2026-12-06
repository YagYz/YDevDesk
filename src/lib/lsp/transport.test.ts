// Çalıştırma: node --test src/lib/lsp/transport.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { LspTransport, type TransportIO } from "./transport.ts";

function fakeIO() {
  const listeners = new Map<string, (payload: unknown) => void>();
  const sent: any[] = [];
  const io: TransportIO = {
    listen: async (event, cb) => {
      listeners.set(event, cb);
      return () => listeners.delete(event);
    },
    invoke: async (cmd, args) => {
      if (cmd === "lsp_send") sent.push(JSON.parse((args as { message: string }).message));
    },
  };
  return { io, listeners, sent, emit: (event: string, payload: unknown) => listeners.get(event)?.(payload) };
}

test("istek cevapla eşleşir", async () => {
  const f = fakeIO();
  const t = new LspTransport("s1", f.io);
  await t.start("clangd", [], "/p");
  const p = t.request<{ ok: number }>("x/y", { a: 1 });
  assert.equal(f.sent[0].method, "x/y");
  f.emit("lsp-msg-s1", JSON.stringify({ jsonrpc: "2.0", id: f.sent[0].id, result: { ok: 1 } }));
  assert.deepEqual(await p, { ok: 1 });
});

test("hata cevabı reddeder", async () => {
  const f = fakeIO();
  const t = new LspTransport("s2", f.io);
  await t.start("c", [], "/p");
  const p = t.request("x", {});
  f.emit("lsp-msg-s2", JSON.stringify({ jsonrpc: "2.0", id: f.sent[0].id, error: { code: -32601, message: "yok" } }));
  await assert.rejects(p, /yok/);
});

test("zaman aşımında reddeder", async () => {
  const f = fakeIO();
  const t = new LspTransport("s3", f.io);
  await t.start("c", [], "/p");
  await assert.rejects(t.request("x", {}, 20), /zaman aşımı/i);
});

test("bildirimler kayıtlı işleyiciye gider", async () => {
  const f = fakeIO();
  const t = new LspTransport("s4", f.io);
  await t.start("c", [], "/p");
  let got: unknown = null;
  t.onNotification("textDocument/publishDiagnostics", (p) => (got = p));
  f.emit("lsp-msg-s4", JSON.stringify({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: "u" } }));
  assert.deepEqual(got, { uri: "u" });
});

test("sunucunun istekleri cevaplanır", async () => {
  const f = fakeIO();
  const t = new LspTransport("s5", f.io);
  await t.start("c", [], "/p");
  f.emit("lsp-msg-s5", JSON.stringify({ jsonrpc: "2.0", id: 7, method: "workspace/configuration", params: { items: [{}, {}] } }));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(f.sent.at(-1), { jsonrpc: "2.0", id: 7, result: [null, null] });
  f.emit("lsp-msg-s5", JSON.stringify({ jsonrpc: "2.0", id: 8, method: "window/workDoneProgress/create", params: {} }));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(f.sent.at(-1), { jsonrpc: "2.0", id: 8, result: null });
});

test("süreç çıkınca bekleyen istekler reddedilir", async () => {
  const f = fakeIO();
  const t = new LspTransport("s6", f.io);
  await t.start("c", [], "/p");
  let code: number | null | undefined;
  t.onExit((c) => (code = c));
  const p = t.request("x", {});
  f.emit("lsp-exit-s6", 1);
  await assert.rejects(p, /kapandı/i);
  assert.equal(code, 1);
});
