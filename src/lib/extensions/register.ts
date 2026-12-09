import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { shikiToMonaco } from "@shikijs/monaco";
import { applyEditorTheme, detectLanguage, monaco, setupMonaco, ydevdeskShikiThemes } from "../editor/monacoSetup";
import { subscribeEditorTokens } from "../editor/editorTokens";
import { registerKnownThemes } from "../editor/themeChoice";
import { api } from "../tauri";
import type { ExtensionInfo } from "../../types";
import { parseContributes, type Contributes } from "./manifest";
import { markExtensionLoaded, setExtensionErrors } from "./status";

/**
 * Eklenti katkılarını (dil, grammar, snippet, tema) Monaco'ya kaydeder. Eklentiler yalnızca veridir:
 * hiçbir eklenti kodu çalışmaz. TextMate grammar'lar Shiki + JS regex motoru ile işlenir (wasm yok);
 * motor `forgiving` kipindedir, desteklenmeyen bir desen eşleşmez ve editör düz metne yakın devam eder.
 */

/** VS Code JSONC (yorum + sondaki virgül) dosyalarını okur. */
export function parseJsonLoose(text: string): unknown {
  let out = "";
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      out += ch;
      if (ch === "\\") out += text[++i] ?? "";
      else if (ch === '"') inStr = false;
    } else if (ch === '"') {
      inStr = true;
      out += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else out += ch;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

let highlighter: HighlighterCore | null = null;
let originals: { setTheme: typeof monaco.editor.setTheme; create: typeof monaco.editor.create } | null = null;
const registeredLangs = new Set<string>();
const snippetLangs = new Map<string, { prefix: string; body: string; label: string; description?: string }[]>();
const done = new Set<string>(); // `<id>@<version>`
let queue: Promise<unknown> = Promise.resolve();

async function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighter) {
    highlighter = await createHighlighterCore({
      themes: ydevdeskShikiThemes() as never[],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  }
  return highlighter;
}

/** shikiToMonaco, setTheme/create'i sarar; tekrar çağrılmadan önce özgün işlevleri geri koyar (zincirleme sarma olmasın). */
function rewire(h: HighlighterCore) {
  if (originals) {
    monaco.editor.setTheme = originals.setTheme;
    monaco.editor.create = originals.create;
  } else {
    originals = { setTheme: monaco.editor.setTheme, create: monaco.editor.create };
  }
  shikiToMonaco(h, monaco);
}

const asArray = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);

async function readJson(id: string, rel: string): Promise<unknown> {
  return parseJsonLoose(await api.readExtensionFile(id, rel));
}

/** Tek bir eklentiyi kaydeder; biri başarısız olsa da diğer katkılar yüklenir. Hata iletilerini döner. */
export async function registerExtension(info: ExtensionInfo, c: Contributes): Promise<string[]> {
  setupMonaco();
  const errors: string[] = [];
  let shikiTouched = false;
  const newThemes: string[] = [];

  for (const lang of c.languages) {
    try {
      if (!registeredLangs.has(lang.id)) {
        monaco.languages.register({ id: lang.id, aliases: lang.aliases, extensions: lang.extensions, filenames: lang.filenames });
        registeredLangs.add(lang.id);
      }
      if (lang.configuration) {
        const cfg = (await readJson(info.id, lang.configuration)) as monaco.languages.LanguageConfiguration;
        monaco.languages.setLanguageConfiguration(lang.id, cfg);
      }
    } catch (e) {
      errors.push(`dil "${lang.id}": ${String(e)}`);
    }
  }

  for (const g of c.grammars) {
    try {
      const raw = (await readJson(info.id, g.path)) as Record<string, unknown>;
      const h = await getHighlighter();
      await h.loadLanguage({ ...raw, name: g.language, scopeName: g.scopeName } as never);
      shikiTouched = true;
    } catch (e) {
      errors.push(`grammar "${g.language}": ${String(e)}`);
    }
  }

  for (const th of c.themes) {
    try {
      const raw = (await readJson(info.id, th.path)) as Record<string, unknown>;
      const name = `ext:${info.id}:${th.label}`;
      const type = /light/i.test(th.uiTheme) && !/dark/i.test(th.uiTheme) ? "light" : "dark";
      const h = await getHighlighter();
      await h.loadTheme({ ...raw, name, type } as never);
      newThemes.push(name);
      shikiTouched = true;
    } catch (e) {
      errors.push(`tema "${th.label}": ${String(e)}`);
    }
  }

  for (const sn of c.snippets) {
    try {
      const raw = (await readJson(info.id, sn.path)) as Record<string, { prefix?: unknown; body?: unknown; description?: unknown }>;
      const items = Object.entries(raw).flatMap(([label, s]) => {
        const body = asArray(s?.body).join("\n");
        return asArray(s?.prefix).map((prefix) => ({
          prefix,
          body,
          label,
          description: typeof s?.description === "string" ? s.description : undefined,
        }));
      });
      const list = snippetLangs.get(sn.language);
      if (list) list.push(...items);
      else {
        snippetLangs.set(sn.language, items);
        monaco.languages.registerCompletionItemProvider(sn.language, {
          provideCompletionItems(model, pos) {
            const w = model.getWordUntilPosition(pos);
            const range = { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn };
            return {
              suggestions: (snippetLangs.get(sn.language) ?? []).map((s) => ({
                label: s.prefix,
                detail: s.label,
                documentation: s.description,
                kind: monaco.languages.CompletionItemKind.Snippet,
                insertText: s.body,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                range,
              })),
            };
          },
        });
      }
    } catch (e) {
      errors.push(`snippet "${sn.language}": ${String(e)}`);
    }
  }

  if (shikiTouched) {
    try {
      rewire(await getHighlighter());
    } catch (e) {
      errors.push(`Shiki: ${String(e)}`);
    }
  }
  if (newThemes.length) registerKnownThemes(newThemes);
  if (shikiTouched || newThemes.length) applyEditorTheme();
  return errors;
}

/** Açık, dili düz metin görünen modelleri (eklenti yenilemesinden sonra) doğru dile geçirir. */
function refreshOpenModelLanguages() {
  for (const m of monaco.editor.getModels()) {
    if (m.getLanguageId() !== "plaintext") continue;
    const id = detectLanguage(m.uri.path);
    if (id !== "plaintext") monaco.editor.setModelLanguage(m, id);
  }
}

/** Etkin, hatasız ve henüz kaydedilmemiş eklentileri kaydeder (sıralı; eşzamanlı çağrılar kuyruğa girer). */
export function applyExtensions(list: ExtensionInfo[], disabled: string[]): Promise<void> {
  const run = async () => {
    for (const info of list) {
      if (info.error || disabled.includes(info.id)) continue;
      const key = `${info.id}@${info.version}`;
      if (done.has(key)) continue;
      done.add(key);
      const { value, errors: parseErrors } = parseContributes(info.contributes);
      const errs = [...parseErrors, ...(await registerExtension(info, value).catch((e) => [String(e)]))];
      setExtensionErrors(info.id, errs);
      markExtensionLoaded(info.id);
    }
    refreshOpenModelLanguages();
  };
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

/** Listeyi diskten okuyup uygular (editör ilk açılırken ve "Yenile"de). */
export async function syncExtensions(disabled: string[]): Promise<ExtensionInfo[]> {
  const list = await api.listExtensions();
  await applyExtensions(list, disabled);
  return list;
}

/**
 * Yerleşik diller için VS Code'daki gibi TextMate (Shiki) renklendirmesi. Dilin grammar'ı ilk kullanımda
 * yüklenir; yüklü bir (eklenti) grammar'ı varsa dokunulmaz. Monaco dil kimliği → Shiki grammar modülü.
 */
type GrammarLoad = () => Promise<{ default: unknown }>;
const BUILTIN_GRAMMARS: Record<string, { load: GrammarLoad; alias?: string }> = {
  javascript: { load: () => import("@shikijs/langs/javascript") },
  typescript: { load: () => import("@shikijs/langs/tsx"), alias: "typescript" },
  json: { load: () => import("@shikijs/langs/jsonc"), alias: "json" },
  css: { load: () => import("@shikijs/langs/css") },
  scss: { load: () => import("@shikijs/langs/scss") },
  less: { load: () => import("@shikijs/langs/less") },
  html: { load: () => import("@shikijs/langs/html") },
  xml: { load: () => import("@shikijs/langs/xml") },
  markdown: { load: () => import("@shikijs/langs/markdown") },
  yaml: { load: () => import("@shikijs/langs/yaml") },
  python: { load: () => import("@shikijs/langs/python") },
  rust: { load: () => import("@shikijs/langs/rust") },
  go: { load: () => import("@shikijs/langs/go") },
  c: { load: () => import("@shikijs/langs/c") },
  cpp: { load: () => import("@shikijs/langs/cpp") },
  java: { load: () => import("@shikijs/langs/java") },
  csharp: { load: () => import("@shikijs/langs/csharp") },
  php: { load: () => import("@shikijs/langs/php") },
  ruby: { load: () => import("@shikijs/langs/ruby") },
  sql: { load: () => import("@shikijs/langs/sql") },
  lua: { load: () => import("@shikijs/langs/lua") },
  kotlin: { load: () => import("@shikijs/langs/kotlin") },
  swift: { load: () => import("@shikijs/langs/swift") },
  dart: { load: () => import("@shikijs/langs/dart") },
  shell: { load: () => import("@shikijs/langs/shellscript"), alias: "shell" },
  powershell: { load: () => import("@shikijs/langs/powershell") },
  dockerfile: { load: () => import("@shikijs/langs/dockerfile") },
  ini: { load: () => import("@shikijs/langs/ini") },
};

const builtinDone = new Set<string>();

export function hasBuiltinGrammar(langId: string): boolean {
  return langId in BUILTIN_GRAMMARS;
}

export async function ensureBuiltinHighlight(langId: string): Promise<void> {
  const def = BUILTIN_GRAMMARS[langId];
  if (!def || builtinDone.has(langId)) return;
  builtinDone.add(langId);
  try {
    setupMonaco();
    const h = await getHighlighter();
    if (h.getLoadedLanguages().includes(langId)) return; // eklenti grammar'ı zaten var
    const arr = (await def.load()).default as Record<string, unknown>[];
    const main = arr[arr.length - 1];
    const aliases = [...((main.aliases as string[] | undefined) ?? []), ...(def.alias ? [def.alias] : [])];
    await h.loadLanguage(...(arr.slice(0, -1) as never[]), { ...main, aliases } as never);
    rewire(h);
    applyEditorTheme();
  } catch (e) {
    builtinDone.delete(langId);
    console.warn(`Renklendirme grammar'ı yüklenemedi (${langId}):`, e);
  }
}

/** Tema değişince editör renk geçersiz kılmaları değişebilir: yeni adlı Shiki temasını yükleyip Monaco'ya bağlar. */
async function syncEditorThemeVariant(): Promise<void> {
  try {
    if (highlighter) {
      for (const t of ydevdeskShikiThemes()) {
        if (!highlighter.getLoadedThemes().includes(t.name)) await highlighter.loadTheme(t as never);
      }
      rewire(highlighter);
    }
    applyEditorTheme();
  } catch (e) {
    console.warn("Editör teması güncellenemedi:", e);
  }
}
subscribeEditorTokens(() => void syncEditorThemeVariant());
