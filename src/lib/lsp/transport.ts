/** Tauri'ye bağımlılığı soyutlar; testte sahte `TransportIO` verilir. */
export type TransportIO = {
  listen: (event: string, cb: (payload: unknown) => void) => Promise<() => void>;
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
};

async function tauriIO(): Promise<TransportIO> {
  const [{ listen }, { invoke }] = await Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")]);
  return {
    listen: (event, cb) => listen(event, (e) => cb(e.payload)),
    invoke: (cmd, args) => invoke(cmd, args),
  };
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

/** Sunucunun bize gönderdiği isteklere verdiğimiz sabit cevaplar (istemci bu özellikleri desteklemiyor). */
function replyToServerRequest(method: string, params: any): unknown {
  switch (method) {
    case "workspace/configuration":
      return Array.isArray(params?.items) ? params.items.map(() => null) : [];
    default:
      return null;
  }
}

export class LspTransport {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly handlers = new Map<string, (params: any) => void>();
  private readonly exitCbs: ((code: number | null) => void)[] = [];
  private readonly logCbs: ((line: string) => void)[] = [];
  private unlisten: (() => void)[] = [];
  private io: TransportIO | null;
  private closed = false;

  readonly id: string;

  constructor(id: string, io?: TransportIO) {
    this.id = id;
    this.io = io ?? null;
  }

  async start(command: string, args: string[], cwd: string): Promise<void> {
    const io = (this.io ??= await tauriIO());
    this.unlisten = await Promise.all([
      io.listen(`lsp-msg-${this.id}`, (p) => this.onMessage(String(p))),
      io.listen(`lsp-log-${this.id}`, (p) => this.logCbs.forEach((cb) => cb(String(p)))),
      io.listen(`lsp-exit-${this.id}`, (p) => this.handleExit(typeof p === "number" ? p : null)),
    ]);
    await io.invoke("lsp_start", { id: this.id, command, args, cwd });
  }

  request<T = unknown>(method: string, params: unknown, timeoutMs = 30000): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`LSP isteği zaman aşımına uğradı: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params }).catch((e) => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      });
    });
  }

  notify(method: string, params: unknown): void {
    void this.send({ jsonrpc: "2.0", method, params }).catch(() => {});
  }

  onNotification(method: string, cb: (params: any) => void): void {
    this.handlers.set(method, cb);
  }
  onExit(cb: (code: number | null) => void): void {
    this.exitCbs.push(cb);
  }
  onLog(cb: (line: string) => void): void {
    this.logCbs.push(cb);
  }

  async stop(): Promise<void> {
    this.dispose();
    try {
      await this.io?.invoke("lsp_stop", { id: this.id });
    } catch {
      /* süreç zaten kapanmış olabilir */
    }
  }

  private async send(msg: unknown): Promise<void> {
    if (!this.io) throw new Error("LSP taşıyıcısı başlatılmadı");
    await this.io.invoke("lsp_send", { id: this.id, message: JSON.stringify(msg) });
  }

  private onMessage(text: string) {
    let msg: any;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.method !== undefined && msg.id !== undefined) {
      // sunucudan istek
      void this.send({ jsonrpc: "2.0", id: msg.id, result: replyToServerRequest(msg.method, msg.params) }).catch(() => {});
    } else if (msg.method !== undefined) {
      this.handlers.get(msg.method)?.(msg.params);
    } else if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message ?? "LSP hatası"));
      else p.resolve(msg.result);
    }
  }

  private handleExit(code: number | null) {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("Dil sunucusu kapandı"));
      this.pending.delete(id);
    }
    this.dispose();
    this.exitCbs.forEach((cb) => cb(code));
  }

  private dispose() {
    if (this.closed) return;
    this.closed = true;
    this.unlisten.forEach((u) => u());
    this.unlisten = [];
  }
}
