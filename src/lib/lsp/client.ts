import { LspTransport } from "./transport.ts";
import { pathToUri } from "./convert.ts";
import type { ServerDef } from "./types.ts";

/** Tek bir sunucu sürecinin LSP oturumu: initialize/initialized ve kapanış. */
export class LspClient {
  capabilities: any = {};

  readonly transport: LspTransport;
  readonly def: ServerDef;
  readonly root: string;

  constructor(transport: LspTransport, def: ServerDef, root: string) {
    this.transport = transport;
    this.def = def;
    this.root = root;
  }

  async initialize(): Promise<void> {
    const rootUri = pathToUri(this.root);
    const result = await this.transport.request<{ capabilities: any }>(
      "initialize",
      {
        processId: null,
        clientInfo: { name: "YDevDesk" },
        rootUri,
        workspaceFolders: [{ uri: rootUri, name: this.root.split(/[\\/]/).pop() || this.root }],
        initializationOptions: this.def.initializationOptions,
        capabilities: {
          general: { positionEncodings: ["utf-16"] },
          textDocument: {
            synchronization: { dynamicRegistration: false, didSave: true },
            completion: {
              completionItem: {
                snippetSupport: true,
                documentationFormat: ["markdown", "plaintext"],
                resolveSupport: { properties: ["documentation", "detail", "additionalTextEdits"] },
                insertReplaceSupport: true,
              },
              contextSupport: true,
            },
            hover: { contentFormat: ["markdown", "plaintext"] },
            signatureHelp: {
              signatureInformation: { documentationFormat: ["markdown", "plaintext"], parameterInformation: { labelOffsetSupport: true } },
            },
            definition: { linkSupport: true },
            publishDiagnostics: { relatedInformation: false },
          },
          workspace: { workspaceFolders: true, configuration: true },
          window: { workDoneProgress: false },
        },
      },
      60000,
    );
    this.capabilities = result?.capabilities ?? {};
    this.transport.notify("initialized", {});
  }

  async shutdown(): Promise<void> {
    try {
      await this.transport.request("shutdown", null, 3000);
      this.transport.notify("exit", null);
    } catch {
      /* sunucu cevap vermiyorsa süreç zorla kapatılır */
    }
    await this.transport.stop();
  }
}
