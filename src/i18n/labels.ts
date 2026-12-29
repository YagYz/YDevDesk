import type { TKey } from "./index.ts";
import type { TFn } from "./useT";
import type { AgentCliInfo, TerminalPreset } from "../types";

/** Sözlükte `key` varsa çevirisi, yoksa kaynaktaki metin (harici modüller sözlüğe girmek zorunda değil). */
function orElse(t: TFn, key: string, fallback: string): string {
  const v = t(key as TKey);
  return v === key ? fallback : v;
}

type ModuleText = { id: string; title: string; description: string };
export const moduleTitle = (t: TFn, m: Pick<ModuleText, "id" | "title">) => orElse(t, `module.${m.id}.title`, m.title);
export const moduleDesc = (t: TFn, m: Pick<ModuleText, "id" | "description">) => orElse(t, `module.${m.id}.desc`, m.description);

export const agentDesc = (t: TFn, a: Pick<AgentCliInfo, "id" | "description">) => orElse(t, `agent.${a.id}.desc`, a.description);

/** Hazır oturumlar kullanıcı ayarında durur; yalnızca dokunulmamış varsayılan açıklama çevrilir. */
export const presetDesc = (t: TFn, p: Pick<TerminalPreset, "id" | "description">) =>
  p.id === "shell" && p.description === "Yerel kabuk" ? t("preset.shell.desc") : p.description;

/** Rust tarafının ürettiği sabit Türkçe durum metinleri. Listede olmayan metin (dosya adı, komut) aynen döner. */
const BACKEND_TEXT: Record<string, TKey> = {
  "YDevDesk hazır.": "status.ready",
  "Komut yürütüldü": "tool.commandRun",
  "İşlem yapıldı": "tool.done",
  "Web araması": "tool.webSearch",
};
const ACTIVE_PREFIX = "Ajan Aktif: ";

export function agentText(t: TFn, text: string): string {
  if (Object.prototype.hasOwnProperty.call(BACKEND_TEXT, text)) return t(BACKEND_TEXT[text]);
  if (!text.startsWith(ACTIVE_PREFIX)) return text;
  const [tool, ...rest] = text.slice(ACTIVE_PREFIX.length).split(" → ");
  const detail = rest.length > 0 ? `${tool} → ${agentText(t, rest.join(" → "))}` : tool;
  return t("status.agentActive", { detail });
}
