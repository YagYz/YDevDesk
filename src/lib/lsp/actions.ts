import type { LibraryEntry } from "./types.ts";

/**
 * Panellerin çağırdığı eylemler. Gövdeleri LSP kayıt defteri (`registry.ts`) başlatılınca `setLspActions` ile bağlanır;
 * o zamana kadar sessizce hiçbir şey yapmaz.
 */
export type LspActions = {
  /** Çökme sayacını sıfırlar ve sunucuyu yeniden başlatır. */
  restart: (key: string) => void;
  /** Eksik sunucu/önkoşul için probe'u yeniden çalıştırır (Kur sonrası "Yeniden dene"). */
  retry: (extId: string) => void;
  grantTrust: (id: string) => void;
  denyTrust: (id: string) => void;
  /** Kütüphaneden indirir/kurar ve eklentileri yeniden yükler. */
  installLibrary: (entry: LibraryEntry) => Promise<void>;
};

export const lspActions: LspActions = {
  restart: () => {},
  retry: () => {},
  grantTrust: () => {},
  denyTrust: () => {},
  installLibrary: async () => {},
};

export function setLspActions(impl: Partial<LspActions>) {
  Object.assign(lspActions, impl);
}
