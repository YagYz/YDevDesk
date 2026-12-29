# YDevDesk Modül Geliştirme Rehberi

Yeni bir modül eklemek için çekirdek dosyalara (`registry.ts`, `Workspace.tsx`, `TitleBar.tsx`) dokunmanız gerekmez.

## 1. Klasör ve Manifest Oluşturun

`src/modules/<modul-id>/manifest.ts` dosyasını oluşturun:

```ts
import { Box } from "lucide-react";
import type { ModuleManifest } from "../../sdk/moduleSdk";
import MyPanel from "./MyPanel";

const manifest: ModuleManifest = {
  id: "my_module",
  title: "Modül Başlığı",
  description: "Kısa açıklama",
  icon: Box,
  component: MyPanel,
  width: 320,
  order: 100,
};

export default manifest;
```

Manifest metinleri varsayılandır. İki dilde ad için `src/i18n/locales/{tr,en}/main.json` dosyalarına `module.<id>.title` ve `module.<id>.desc` ekleyin (`src/i18n/i18n.test.ts` denetler).

## 2. Çekirdek Servislere Erişin

Modül bileşeninizde `useModuleSDK("my_module")` kullanın:

- `sdk.terminal.run("...")` — aktif terminalde komut çalıştırır
- `sdk.markdown.open({ path })` — merkez sekmede Markdown açar
- `sdk.notify(title, body)` — masaüstü bildirimi gönderir
- `sdk.storage.get / set` — modüle özel izole `localStorage`
- `sdk.connections.projectRoots` — Ayarlar'daki proje dizinleri
- `useVisibilityPoll(fn, ms)` — pencere gizliyken otomatik duran polling

## 3. Komut Paletine (Ctrl+K) Komut Ekleyin

Manifest'e `commands` eklemek modülün komutlarını palette aratılabilir yapar. Fonksiyon palet her açıldığında çağrılır ve modülün SDK'sını alır:

```ts
const manifest: ModuleManifest = {
  // ...
  commands: (sdk) => [
    {
      id: "status",
      title: "Git: durumu göster",
      keywords: ["değişiklik", "diff"],
      run: () => sdk.terminal.run("git status"),
    },
  ],
};
```

Palet önekleri: önek yok = arama, `>` terminal komutu, `+` YDevHub notu, `~` bilgi ağı kaydı, `@` açık paneller.

Kod yazmadan komut eklemek için `~/.config/ydevdesk/commands/*.json` içine `{ "title", "command", "subtitle?", "keywords?", "group?", "new_terminal?" }` nesnesi (veya bunların dizisini) bırakın. Dosya başına en çok 64 KB, toplam 200 komut okunur.

