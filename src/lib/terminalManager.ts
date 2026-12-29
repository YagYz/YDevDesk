import { tActive } from "../i18n/index.ts";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { friendlyErrorMessage } from "./errors";
import { createWheelStepper, effectiveFont, loadZoom, saveZoom, stepZoom } from "./terminalZoom";

export const DEFAULT_TERMINAL_COLORS: Record<string, string> = {
  background: "#06090e",
  foreground: "#f0f6fc",
  cursor: "#00d2ff",
  selectionBackground: "rgba(0, 210, 255, 0.25)",
  black: "#0a111a",
  red: "#ff6b81",
  green: "#2ed573",
  yellow: "#ffa502",
  blue: "#1e90ff",
  magenta: "#70a1ff",
  cyan: "#00d2ff",
  white: "#f0f6fc",
  brightBlack: "#2f3640",
  brightRed: "#ff4757",
  brightGreen: "#7bed9f",
  brightYellow: "#eccc68",
  brightBlue: "#70a1ff",
  brightMagenta: "#a4b0be",
  brightCyan: "#70edff",
  brightWhite: "#ffffff",
};

/** `#rgb`/`#rrggbb` rengi verilen alfa ile rgba()'ya çevirir; başka biçimlere dokunmaz. */
export function withAlpha(color: string, alpha: number): string {
  if (alpha >= 1) return color;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const FONT =
  '"JetBrainsMono Nerd Font", "JetBrainsMono Nerd Font Mono", "MesloLGS Nerd Font", "JetBrains Mono", Menlo, Monaco, monospace';

/** Onay bu kadar çıktı işlenince toplu gönderilir; Rust'taki MAX_UNACKED'den küçük olmalı. */
const ACK_BATCH = 64 * 1024;

type Entry = {
  term: Terminal;
  fit: FitAddon;
  disposed: boolean;
  unlisten: UnlistenFn[];
  opened: boolean;
  scrollTimer?: number;
  /** Kabuk ilk çıktıyı verdi (hazır). */
  ready?: boolean;
  /** Hazır olunca yazılacak komutlar (ilk çıktıdan sonra kısa gecikmeyle). */
  pending?: string[];
};

/**
 * Terminal örneklerini React yaşam döngüsünün dışında tutar.
 * Panel sekmeleri arası geçişte (DOM sökülüp takılırken) terminal ve PTY oturumu korunur;
 * yalnızca dispose() çağrıldığında kabuk süreci sonlandırılır.
 */
class TerminalManager {
  private entries = new Map<string, Entry>();
  private currentTheme: Record<string, string> = { ...DEFAULT_TERMINAL_COLORS };
  /** Temadaki yazı boyutu; ekrandaki boyut buna `zoom` eklenerek bulunur. */
  private fontSize = 13;
  private zoom = loadZoom();
  private cursorStyle: "block" | "underline" | "bar" = "block";

  /** Renkleri varsayılan palet üstüne bindirir; arkaplan opaklığı rgba'ya çevrilerek uygulanır. */
  applyTheme(cfg: {
    colors?: Record<string, string>;
    opacity?: number;
    fontSize?: number;
    cursorStyle?: "block" | "underline" | "bar";
  }): void {
    const merged = { ...DEFAULT_TERMINAL_COLORS, ...(cfg.colors ?? {}) };
    merged.background = withAlpha(merged.background, cfg.opacity ?? 1);
    this.currentTheme = merged;
    this.fontSize = cfg.fontSize ?? 13;
    this.cursorStyle = cfg.cursorStyle ?? "block";
    for (const entry of this.entries.values()) {
      if (entry.disposed) continue;
      entry.term.options.theme = this.currentTheme;
      entry.term.options.cursorStyle = this.cursorStyle;
    }
    this.applyFont();
  }

  private applyFont(): void {
    const size = effectiveFont(this.fontSize, this.zoom);
    for (const [id, entry] of this.entries) {
      if (entry.disposed || entry.term.options.fontSize === size) continue;
      entry.term.options.fontSize = size;
      if (entry.opened) this.fit(id);
    }
  }

  /** Bütün terminallerin yazısını büyütür (+1) / küçültür (-1); 0 temadaki boyuta döner. */
  zoomBy(step: number): void {
    this.zoom = step === 0 ? 0 : stepZoom(this.fontSize, this.zoom, step);
    saveZoom(this.zoom);
    this.applyFont();
  }

  /** Odaktaki terminalde seçili metni panoya kopyalar. */
  copySelection(): void {
    for (const { term } of this.entries.values()) {
      if (!term.element?.contains(document.activeElement)) continue;
      const sel = term.getSelection();
      if (sel) navigator.clipboard.writeText(sel).catch(() => {});
    }
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  attach(id: string, container: HTMLElement, initCmd?: string, cwd?: string): void {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = this.create(id, initCmd, cwd);
    }
    if (!entry.opened) {
      entry.term.open(container);
      entry.opened = true;
      const showScrollbar = () => {
        const xtermEl = entry?.term.element;
        if (!xtermEl) return;
        xtermEl.classList.add("is-scrolling");
        if (entry!.scrollTimer) window.clearTimeout(entry!.scrollTimer);
        entry!.scrollTimer = window.setTimeout(() => {
          xtermEl.classList.remove("is-scrolling");
        }, 1200);
      };
      const vp = entry.term.element?.querySelector(".xterm-viewport");
      vp?.addEventListener("scroll", showScrollbar, { passive: true });
      vp?.addEventListener("wheel", showScrollbar, { passive: true });

      // Ctrl+tekerlek yazıyı büyütür; capture: fare izleyen TUI'lere (vim, ajanlar) kaydırma olarak gitmesin.
      const wheelStep = createWheelStepper();
      entry.term.element?.addEventListener(
        "wheel",
        (e) => {
          if (!e.ctrlKey) return;
          e.preventDefault();
          e.stopPropagation();
          const dir = wheelStep(e.deltaY, e.deltaMode);
          if (dir) this.zoomBy(dir);
        },
        { passive: false, capture: true },
      );

      // Click-to-Cursor: normal tamponda ve fare izleme kapalıyken tıklanan sütuna ok tuşu gönderir.
      let downPos: { x: number; y: number } | null = null;
      const screenEl = entry.term.element?.querySelector(".xterm-screen") as HTMLElement | null;
      screenEl?.addEventListener("mousedown", (e) => {
        if (e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
          downPos = { x: e.clientX, y: e.clientY };
        } else {
          downPos = null;
        }
      });
      screenEl?.addEventListener("mouseup", (e) => {
        if (!downPos || e.button !== 0 || entry?.disposed) return;
        const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
        downPos = null;
        if (dist >= 4) return;
        const term = entry!.term;
        if (term.hasSelection() || term.modes.mouseTrackingMode !== "none") return;
        if (term.buffer.active.type !== "normal") return;

        const core = (term as unknown as { _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } } } })._core;
        const cell = core?._renderService?.dimensions?.css?.cell;
        if (!cell || cell.width <= 0 || cell.height <= 0) return;

        const rect = screenEl.getBoundingClientRect();
        const targetCol = Math.max(0, Math.min(term.cols - 1, Math.floor((e.clientX - rect.left) / cell.width)));
        const targetRow = Math.max(0, Math.min(term.rows - 1, Math.floor((e.clientY - rect.top) / cell.height)));
        const buf = term.buffer.active;
        const curCol = buf.cursorX;
        const curRow = buf.cursorY;

        let sameWrappedBlock = targetRow === curRow;
        if (!sameWrappedBlock) {
          const minR = Math.min(curRow, targetRow);
          const maxR = Math.max(curRow, targetRow);
          sameWrappedBlock = true;
          for (let r = minR + 1; r <= maxR; r++) {
            if (!buf.getLine(buf.viewportY + r)?.isWrapped) {
              sameWrappedBlock = false;
              break;
            }
          }
        }
        const targetLineStr = buf.getLine(buf.viewportY + targetRow)?.translateToString(true) ?? "";
        if (targetLineStr.trim().length === 0) return;

        // Yalnızca aynı satırda veya gerçekten sarılı (isWrapped) komut bloğunda yatay ok (\x1b[C / \x1b[D) gönder.
        // Dikey ok (\x1b[A / \x1b[B) asla gönderilmez; böylece boş/eski satıra tıklayınca kabuk geçmişi tetiklenmez.
        if (!sameWrappedBlock) return;

        const clampedCol = Math.min(targetCol, targetLineStr.length);
        const delta = (targetRow - curRow) * term.cols + (clampedCol - curCol);
        if (delta === 0) return;
        const arrow = delta > 0 ? "\x1b[C" : "\x1b[D";
        const count = Math.min(Math.abs(delta), term.cols * 4);
        invoke("write_pty", { sessionId: id, data: arrow.repeat(count) }).catch(() => {});
      });

      document.fonts?.ready?.then(() => {
        if (!entry || entry.disposed) return;
        const core = (entry.term as unknown as { _core?: { _charSizeService?: { measure?: () => void } } })._core;
        core?._charSizeService?.measure?.();
        entry.term.clearTextureAtlas();
        this.fit(id);
      });
    } else if (entry.term.element && entry.term.element.parentElement !== container) {
      container.appendChild(entry.term.element);
    }
    this.fit(id);
    window.setTimeout(() => {
      if (!entry?.disposed) this.fit(id);
    }, 80);
  }

  private create(id: string, initCmd?: string, cwd?: string): Entry {
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: FONT,
      fontSize: effectiveFont(this.fontSize, this.zoom),
      cursorStyle: this.cursorStyle,
      allowTransparency: true,
      lineHeight: 1.25,
      allowProposedApi: true,
      scrollback: 2000,
      theme: this.currentTheme,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    const unicode = new Unicode11Addon();
    term.loadAddon(unicode);
    term.unicode.activeVersion = "11";

    const entry: Entry = { term, fit, disposed: false, unlisten: [], opened: false, pending: this.pendingById.get(id) };
    this.pendingById.delete(id);
    this.entries.set(id, entry);

    term.onData((data) => {
      invoke("write_pty", { sessionId: id, data }).catch(console.error);
    });
    // PTY'ye boyut değişimi toplu gönderilir: her SIGWINCH'te kabuk/ajan TUI'si ekranı (Claude/Codex tüm geçmişi) baştan çizer.
    // Sürükleme boyunca xterm yerelde uyarlanır; PTY'ye yalnızca hareket bittikten sonra son boyut gider.
    let resizeTimer = 0;
    let sent = "";
    term.onResize(({ cols, rows }) => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const key = `${cols}x${rows}`;
        if (entry.disposed || key === sent) return;
        sent = key;
        invoke("resize_pty", { sessionId: id, cols, rows }).catch(() => {});
      }, 300);
    });

    this.start(id, entry, initCmd, cwd).catch((e) => {
      term.write(`\r\n\x1b[31m[${friendlyErrorMessage(e, "pty")}]\x1b[0m\r\n`);
    });
    return entry;
  }

  private async start(id: string, entry: Entry, initCmd?: string, cwd?: string): Promise<void> {
    // İşlenen çıktı Rust'a bildirilir; bildirilmezse okuma durur (sonsuz çıktı belleği doldurmasın).
    let unacked = 0;
    // Önce dinleyiciler kaydedilir, böylece ilk çıktı kaçmaz.
    const unData = await listen<string>(`pty-data-${id}`, (ev) => {
      if (!entry.disposed) {
        const len = ev.payload.length;
        entry.term.write(ev.payload, () => {
          unacked += len;
          if (unacked < ACK_BATCH) return;
          invoke("ack_pty", { sessionId: id, len: unacked }).catch(() => {});
          unacked = 0;
        });
      }
      if (!entry.ready) {
        entry.ready = true;
        // Kabuk (özellikle PowerShell) ilk çıktıdan sonra istemi kurar; kısa bekleyip komutları yaz.
        window.setTimeout(() => this.flushPending(id), 500);
      }
    });
    const unExit = await listen(`pty-exit-${id}`, () => {
      if (!entry.disposed) entry.term.write(`\r\n\x1b[2m[${tActive("term.exited")}]\x1b[0m\r\n`);
    });
    if (entry.disposed) {
      unData();
      unExit();
      return;
    }
    entry.unlisten.push(unData, unExit);

    entry.fit.fit();
    await invoke("start_pty", {
      sessionId: id,
      cols: entry.term.cols,
      rows: entry.term.rows,
      initCmd: initCmd ?? null,
      cwd: cwd ?? null,
    });
    if (entry.disposed) {
      invoke("close_pty", { sessionId: id }).catch(() => {});
    }
  }

  fit(id: string): void {
    const entry = this.entries.get(id);
    if (!entry || !entry.opened) return;
    const el = entry.term.element?.parentElement;
    if (!el || el.clientWidth < 20 || el.clientHeight < 20) return;
    try {
      entry.fit.fit();
    } catch {
      /* henüz ölçülemiyor */
    }
  }

  focus(id: string): void {
    this.entries.get(id)?.term.focus();
  }

  private pendingById = new Map<string, string[]>();

  private flushPending(id: string): void {
    const entry = this.entries.get(id);
    if (!entry || entry.disposed || !entry.pending?.length) return;
    const cmds = entry.pending;
    entry.pending = [];
    for (const c of cmds) this.write(id, c);
  }

  /** Terminal henüz başlamadıysa komutu kabuk hazır olunca (ilk çıktı + gecikme) yazar; hazırsa hemen yazar. */
  queueCommand(id: string, command: string): void {
    const entry = this.entries.get(id);
    if (entry?.ready) {
      this.write(id, command);
    } else if (entry) {
      (entry.pending ??= []).push(command);
    } else {
      this.pendingById.set(id, [...(this.pendingById.get(id) ?? []), command]);
    }
  }

  write(id: string, command: string): void {
    invoke("write_pty", { sessionId: id, data: command + "\r" }).catch(console.error);
    this.focus(id);
  }

  dispose(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.disposed = true;
    entry.unlisten.forEach((u) => {
      try {
        u();
      } catch {
        /* zaten kapalı */
      }
    });
    try {
      entry.term.dispose();
    } catch {
      /* zaten kapalı */
    }
    this.entries.delete(id);
    invoke("close_pty", { sessionId: id }).catch(() => {});
  }
}

export const terminalManager = new TerminalManager();
