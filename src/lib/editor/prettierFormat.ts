import type * as Monaco from "monaco-editor";

/** Monaco dil kimliği → Prettier ayrıştırıcısı. Eklentiler (plugin) yalnızca ilk kullanımda yüklenir. */
export const PARSER_BY_LANGUAGE: Record<string, { parser: string; plugins: ("babel" | "estree" | "typescript" | "postcss" | "html" | "markdown" | "yaml")[] }> = {
  javascript: { parser: "babel", plugins: ["babel", "estree"] },
  typescript: { parser: "typescript", plugins: ["typescript", "estree"] },
  json: { parser: "json", plugins: ["babel", "estree"] },
  css: { parser: "css", plugins: ["postcss"] },
  scss: { parser: "scss", plugins: ["postcss"] },
  less: { parser: "less", plugins: ["postcss"] },
  html: { parser: "html", plugins: ["html", "babel", "estree", "postcss"] },
  markdown: { parser: "markdown", plugins: ["markdown"] },
  yaml: { parser: "yaml", plugins: ["yaml"] },
};

export function canFormat(languageId: string): boolean {
  return languageId in PARSER_BY_LANGUAGE;
}

async function loadPlugin(name: string): Promise<unknown> {
  switch (name) {
    case "babel": return import("prettier/plugins/babel");
    case "estree": return import("prettier/plugins/estree");
    case "typescript": return import("prettier/plugins/typescript");
    case "postcss": return import("prettier/plugins/postcss");
    case "html": return import("prettier/plugins/html");
    case "markdown": return import("prettier/plugins/markdown");
    default: return import("prettier/plugins/yaml");
  }
}

/** Metni Prettier ile biçimlendirir; dil desteklenmiyorsa null. Söz dizimi hatasında fırlatır. */
export async function formatWithPrettier(
  text: string,
  languageId: string,
  opts: { tabSize: number; insertSpaces: boolean },
): Promise<string | null> {
  const cfg = PARSER_BY_LANGUAGE[languageId];
  if (!cfg) return null;
  const [{ format }, ...plugins] = await Promise.all([import("prettier/standalone"), ...cfg.plugins.map(loadPlugin)]);
  return format(text, {
    parser: cfg.parser,
    plugins: plugins as never[],
    tabWidth: opts.tabSize,
    useTabs: !opts.insertSpaces,
    printWidth: 100,
  });
}

let registered = false;

/** Tüm desteklenen diller için "Belgeyi Biçimlendir" (Shift+Alt+F) sağlayıcısını bir kez kaydeder. */
export function registerPrettier(monaco: typeof Monaco): void {
  if (registered) return;
  registered = true;
  for (const lang of Object.keys(PARSER_BY_LANGUAGE)) {
    monaco.languages.registerDocumentFormattingEditProvider(lang, {
      displayName: "Prettier",
      async provideDocumentFormattingEdits(model, options) {
        const text = model.getValue();
        try {
          const out = await formatWithPrettier(text, model.getLanguageId(), options);
          if (out === null || out === text) return [];
          return [{ range: model.getFullModelRange(), text: out }];
        } catch (e) {
          // Söz dizimi hatalı dosya: dokunma, nedenini konsola yaz.
          console.warn("Prettier biçimlendiremedi:", e);
          return [];
        }
      },
    });
  }
}
