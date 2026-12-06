import type * as Monaco from "monaco-editor";
import { completionKindFromLsp, markupToString, severityToMarker, toLspPosition, uriToPath } from "./convert.ts";

type M = typeof Monaco;

/** Sağlayıcıların sunucuyla konuşmak için kullandığı dar arayüz (registry uygular). */
export type ProviderHost = {
  /** Model için çalışan sunucuya istek atar (bekleyen değişiklikleri önce gönderir); sunucu yoksa/çalışmıyorsa null. */
  request: (model: Monaco.editor.ITextModel, method: string, params: any) => Promise<any> | null;
  capabilities: (model: Monaco.editor.ITextModel) => any;
  uri: (model: Monaco.editor.ITextModel) => string;
};

const TRIGGER_CHARS = [".", ":", "<", ">", "/", '"', "'", "#", "(", ",", "-", "@"];

function toRange(monaco: M, r: { start: { line: number; character: number }; end: { line: number; character: number } }) {
  return new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
}

/** Bir dil için tamamlama, hover, imza ve tanıma git sağlayıcılarını kaydeder. */
export function registerProviders(monaco: M, language: string, host: ProviderHost): Monaco.IDisposable[] {
  let lastResolveModel: Monaco.editor.ITextModel | null = null;
  const disposables: Monaco.IDisposable[] = [];

  disposables.push(
    monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters: TRIGGER_CHARS,
      async provideCompletionItems(model, position, context) {
        const p = host.request(model, "textDocument/completion", {
          textDocument: { uri: host.uri(model) },
          position: toLspPosition(position.lineNumber, position.column),
          context: {
            triggerKind: context.triggerKind === 1 ? 2 : context.triggerKind === 2 ? 3 : 1,
            triggerCharacter: context.triggerCharacter,
          },
        });
        if (!p) return { suggestions: [] };
        let res: any;
        try {
          res = await p;
        } catch {
          return { suggestions: [] };
        }
        if (!res) return { suggestions: [] };
        lastResolveModel = model;
        const items: any[] = Array.isArray(res) ? res : (res.items ?? []);
        const word = model.getWordUntilPosition(position);
        const defRange = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
        const suggestions: Monaco.languages.CompletionItem[] = items.map((it) => {
          const label: string = typeof it.label === "string" ? it.label : (it.label?.label ?? "");
          let range: Monaco.languages.CompletionItem["range"] = defRange;
          const te = it.textEdit;
          if (te) {
            const r = te.range ?? te.replace;
            // Monaco çok satırlı aralığı kabul etmez
            if (r && r.start.line === r.end.line) {
              range = te.range ? toRange(monaco, te.range) : { insert: toRange(monaco, te.insert), replace: toRange(monaco, te.replace) };
            }
          }
          return {
            label,
            kind: (monaco.languages.CompletionItemKind as any)[completionKindFromLsp(it.kind)],
            detail: it.detail,
            documentation: it.documentation ? { value: markupToString(it.documentation) } : undefined,
            insertText: te?.newText ?? it.insertText ?? label,
            insertTextRules: it.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            range,
            filterText: it.filterText,
            sortText: it.sortText,
            preselect: it.preselect,
            commitCharacters: it.commitCharacters,
            additionalTextEdits: it.additionalTextEdits?.map((e: any) => ({ range: toRange(monaco, e.range), text: e.newText })),
            _lsp: it,
          } as Monaco.languages.CompletionItem;
        });
        return { suggestions, incomplete: !Array.isArray(res) && !!res.isIncomplete };
      },
      async resolveCompletionItem(item) {
        const raw = (item as any)._lsp;
        const model = lastResolveModel;
        if (!raw || !model || !host.capabilities(model)?.completionProvider?.resolveProvider) return item;
        try {
          const r = await host.request(model, "completionItem/resolve", raw);
          if (!r) return item;
          if (r.documentation) item.documentation = { value: markupToString(r.documentation) };
          if (r.detail) item.detail = r.detail;
          if (r.additionalTextEdits) item.additionalTextEdits = r.additionalTextEdits.map((e: any) => ({ range: toRange(monaco, e.range), text: e.newText }));
        } catch {
          /* çözümleme başarısızsa ham öğe kalır */
        }
        return item;
      },
    }),
  );

  disposables.push(
    monaco.languages.registerHoverProvider(language, {
      async provideHover(model, position) {
        const p = host.request(model, "textDocument/hover", {
          textDocument: { uri: host.uri(model) },
          position: toLspPosition(position.lineNumber, position.column),
        });
        if (!p) return null;
        try {
          const res = await p;
          const text = markupToString(res?.contents);
          if (!text) return null;
          return { contents: [{ value: text }], range: res.range ? toRange(monaco, res.range) : undefined };
        } catch {
          return null;
        }
      },
    }),
  );

  disposables.push(
    monaco.languages.registerSignatureHelpProvider(language, {
      signatureHelpTriggerCharacters: ["(", ","],
      signatureHelpRetriggerCharacters: [")"],
      async provideSignatureHelp(model, position) {
        const p = host.request(model, "textDocument/signatureHelp", {
          textDocument: { uri: host.uri(model) },
          position: toLspPosition(position.lineNumber, position.column),
        });
        if (!p) return null;
        try {
          const res = await p;
          if (!res?.signatures?.length) return null;
          return {
            value: {
              signatures: res.signatures.map((s: any) => ({
                label: s.label,
                documentation: s.documentation ? { value: markupToString(s.documentation) } : undefined,
                parameters: (s.parameters ?? []).map((pa: any) => ({
                  label: pa.label,
                  documentation: pa.documentation ? { value: markupToString(pa.documentation) } : undefined,
                })),
                activeParameter: s.activeParameter,
              })),
              activeSignature: res.activeSignature ?? 0,
              activeParameter: res.activeParameter ?? 0,
            },
            dispose() {},
          };
        } catch {
          return null;
        }
      },
    }),
  );

  disposables.push(
    monaco.languages.registerDefinitionProvider(language, {
      async provideDefinition(model, position) {
        const p = host.request(model, "textDocument/definition", {
          textDocument: { uri: host.uri(model) },
          position: toLspPosition(position.lineNumber, position.column),
        });
        if (!p) return null;
        try {
          const res = await p;
          if (!res) return null;
          const list: any[] = Array.isArray(res) ? res : [res];
          return list.map((l) => ({
            uri: monaco.Uri.file(uriToPath(l.targetUri ?? l.uri)),
            range: toRange(monaco, l.targetSelectionRange ?? l.targetRange ?? l.range),
          }));
        } catch {
          return null;
        }
      },
    }),
  );

  return disposables;
}

/** `publishDiagnostics` verisini Monaco işaretlerine çevirir. */
export function toMarkers(monaco: M, diags: any[]): Monaco.editor.IMarkerData[] {
  return diags.map((d) => ({
    severity: monaco.MarkerSeverity[(({ error: "Error", warning: "Warning", info: "Info", hint: "Hint" }) as const)[severityToMarker(d.severity)]],
    message: d.message,
    source: d.source,
    code: d.code === undefined ? undefined : String(d.code),
    startLineNumber: d.range.start.line + 1,
    startColumn: d.range.start.character + 1,
    endLineNumber: d.range.end.line + 1,
    endColumn: d.range.end.character + 1,
  }));
}
