import type { LucideIcon } from "lucide-react";

/** Komut paletindeki tek bir satır; çekirdek, modül ve kullanıcı komutları aynı biçime çevrilir. */
export type PaletteItem = {
  id: string;
  title: string;
  subtitle?: string;
  keywords?: string[];
  group: string;
  icon?: LucideIcon;
  run: () => void | Promise<void>;
};

const RECENT_KEY = "ydevdesk_palette_recent";
const MAX_RECENT = 8;

export function loadRecents(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export function pushRecent(id: string): void {
  try {
    const next = [id, ...loadRecents().filter((x) => x !== id)].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* depolama yoksa sessiz */
  }
}

const norm = (s: string) => s.toLocaleLowerCase("tr").replace(/ı/g, "i");

function isSubsequence(q: string, text: string): boolean {
  let i = 0;
  for (const ch of text) if (ch === q[i] && ++i === q.length) return true;
  return q.length === 0;
}

/** Tek sözcüğün öğedeki puanı; 0 = eşleşmedi. Başlık eşleşmesi alt metin eşleşmesinden değerlidir. */
function tokenScore(token: string, item: PaletteItem): number {
  const title = norm(item.title);
  if (title.startsWith(token)) return 100;
  if (title.split(/[\s:/_-]+/).some((w) => w.startsWith(token))) return 70;
  if (title.includes(token)) return 45;
  const rest = norm([item.subtitle ?? "", item.group, ...(item.keywords ?? [])].join(" "));
  if (rest.includes(token)) return 25;
  if (token.length >= 3 && isSubsequence(token, title)) return 12;
  return 0;
}

/** Boş sorguda son kullanılanlar önce gelir; doluysa tüm sözcükleri eşleştirenler puana göre sıralanır. */
export function rankItems(items: PaletteItem[], query: string, recents: string[]): PaletteItem[] {
  const tokens = norm(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    const rank = (id: string) => {
      const i = recents.indexOf(id);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    return [...items].sort((a, b) => rank(a.id) - rank(b.id));
  }
  const scored: { item: PaletteItem; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    let total = 0;
    for (const t of tokens) {
      const sc = tokenScore(t, item);
      if (sc === 0) return;
      total += sc;
    }
    const r = recents.indexOf(item.id);
    if (r !== -1) total += MAX_RECENT - r;
    scored.push({ item, score: total, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((x) => x.item);
}

/** Girişin ilk karakteri bir mod öneki ise modu ve geri kalan metni ayırır. */
export type PaletteMode = "search" | "command" | "note" | "log" | "panels";

export const MODE_PREFIX: Record<Exclude<PaletteMode, "search">, string> = {
  command: ">",
  note: "+",
  log: "~",
  panels: "@",
};

export function parseInput(raw: string): { mode: PaletteMode; text: string } {
  for (const [mode, prefix] of Object.entries(MODE_PREFIX) as [Exclude<PaletteMode, "search">, string][]) {
    if (raw.startsWith(prefix)) return { mode, text: raw.slice(prefix.length).replace(/^\s/, "") };
  }
  return { mode: "search", text: raw };
}
