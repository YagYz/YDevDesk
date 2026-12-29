/** Sürüm notları: uygulamayla birlikte gelir (çevrimdışı çalışır, GitHub API sınırına takılmaz). En yeni sürüm başta. */

export const SITE_URL = "https://ydevdesk.yagizpesker.com";
export const KNOWLEDGE_DOCS_URL = `${SITE_URL}/knowledge.html`;

export type ReleaseNote = {
  version: string;
  title: string;
  items: string[];
  /** İngilizce karşılığı; yoksa Türkçesi gösterilir. */
  en?: { title: string; items: string[] };
  /** Pencerede "Ayrıntılar" bağlantısı olarak gösterilir. */
  link?: string;
};

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: "1.7.3",
    title: "Değiştirilebilir kısayollar ve terminal yakınlaştırma",
    items: [
      "Ayarlar > Kısayollar eklendi: uygulama kısayolları değiştirilebilir, kaldırılabilir ve varsayılana döndürülebilir. Çakışan tuşlar uyarılır.",
      "Terminal yazısı Ctrl + fare tekerleği veya Ctrl +/- ile büyüyüp küçülüyor, Ctrl+0 sıfırlıyor. Boyut bu cihazda saklanır.",
      "Saydam temalarda ve arkaplan görselinde menü, Ayarlar ve komut paleti artık okunaklı; kayıtlı tema ayarları değişmez.",
      "Bir pencere açıkken basılan tuşlar arkadaki terminale gitmiyor; Esc yalnızca en üstteki pencereyi kapatıyor.",
      "Sonsuz döngüde çıktı yazan bir program artık uygulamayı şişirip çökertmiyor; Ctrl+C ile durdurulabiliyor.",
      "Editörde Markdown dosyası açıkken Çalıştır tuşu dosyanın önizlemesini gösteriyor.",
      "Ctrl+Tab ile geçilen terminal klavye odağını alıyor; Ctrl+Shift+Tab Linux'ta da çalışıyor.",
      "İngilizce arayüz genişledi: başlık ve durum çubuğu, modül adları, Ajan Durumu, Oturumlar, Araç Akışı, Dosya Yoğunluğu, Hızlı Eylemler, Git, komut paleti ve açılış pencereleri artık iki dilde. Kalan ekranlar sonraki sürümlerde çevrilecek.",
    ],
    en: {
      title: "Customizable shortcuts and terminal zoom",
      items: [
        "Added Settings > Shortcuts: app shortcuts can be changed, removed and restored to their defaults. Conflicting keys are flagged.",
        "Terminal text grows and shrinks with Ctrl + mouse wheel or Ctrl +/-, and Ctrl+0 resets it. The size is stored on this device.",
        "Menus, Settings and the command palette are now readable with transparent themes and background images; saved theme settings do not change.",
        "Keys pressed while a window is open no longer reach the terminal behind it; Esc closes only the topmost window.",
        "A program that prints in an endless loop no longer bloats and crashes the app; you can stop it with Ctrl+C.",
        "When a Markdown file is open in the editor, the Run button shows a preview of the file.",
        "A terminal reached with Ctrl+Tab gets keyboard focus; Ctrl+Shift+Tab also works on Linux.",
        "Wider English interface: the title and status bars, module names, Agent Status, Sessions, Tool Feed, File Activity, Quick Actions, Git, the command palette and the startup windows are now in both languages. The remaining screens will follow in later versions.",
      ],
    },
  },
  {
    version: "1.7.2",
    title: "Panel sürükleme, oturum listesi ve MCP güncelleme düzeltmeleri",
    items: [
      "Panel kenarını sürüklerken panelin başlangıç konumuna zıplayıp geri gelmesi giderildi.",
      "Ayarlar > Genel'e \"Ajan başına oturum sayısı\" eklendi (5-500, varsayılan 30). Sabitlenen oturumlar sınırın dışında kalsa da listede görünür.",
      "Açık bir AI ajan sekmesi kapatılırken onay isteniyor.",
      "Codex config.toml yeniden biçimlendirilse bile MCP güncelleme penceresi her açılışta tekrar çıkmıyor.",
    ],
    en: {
      title: "Panel dragging, session list and MCP update fixes",
      items: [
        "Fixed panels jumping back to their starting position while dragging a panel edge.",
        "Added \"Sessions per agent\" to Settings > General (5-500, default 30). Pinned sessions stay in the list even beyond the limit.",
        "Closing an open AI agent tab now asks for confirmation.",
        "The MCP update window no longer reappears at every start when Codex config.toml has been reformatted.",
      ],
    },
  },
  {
    version: "1.7.1",
    title: "Arkaplan görseli, düzen ve akıcılık düzeltmeleri",
    items: [
      "Arkaplan görseli artık terminal, editör ve markdown panellerinin arkasında da görünüyor; saydam terminal siyah görünmüyor, editörün sağındaki siyah şerit kalktı.",
      "Bir panel kapanınca diğer modüllerin ölçüleri artık bozulmuyor; boşalan alanı terminal/editör alıyor.",
      "Panel boyutlandırırken kasma azaltıldı: terminal sürükleme bitince uyarlanıyor, ajan ekranı her harekette yeniden çizilmiyor.",
      "\"Pencereleri kurtar\" uyarısı temiz kapanıştan sonra artık çıkmıyor; yalnızca gerçekten eksik panel varsa gösteriliyor.",
      "Editör renk geçersiz kılması olan temalarda oluşan \"Illegal theme name\" hatası giderildi.",
    ],
    en: {
      title: "Background image, layout and smoothness fixes",
      items: [
        "The background image now also shows behind the terminal, editor and Markdown panels; a transparent terminal no longer looks black, and the black strip to the right of the editor is gone.",
        "Closing a panel no longer changes the size of other modules; the terminal/editor takes the freed space.",
        "Less stutter when resizing panels: the terminal adapts when dragging ends, and the agent screen is not redrawn on every move.",
        "The \"recover windows\" warning no longer appears after a clean exit; it is shown only when panels are actually missing.",
        "Fixed the \"Illegal theme name\" error in themes that override editor colors.",
      ],
    },
  },
  {
    version: "1.7.0",
    title: "Ajanlar arası iş devri",
    items: [
      "Ajan devri: bir ajan başka bir ajana (Claude, AGY, Codex) iş devredebilir. Hedef terminal boştaysa devir metni otomatik yazılır, yoksa sekmede \"⏳ devir bekliyor\" rozeti görünür; gerekirse yeni ajan sekmesi açılır. Ayarlar > Genel'den varsayılan devir ajanı seçilir.",
      "Ajan devrinde model seçilebilir (ör. agy için gemini-4-neon-high). Hedef ajanda YDevDesk MCP kaydı yoksa devir beklemeden hata verir.",
      "Açılışta ajanların YDevDesk MCP kaydı eksik ya da eskiyse güncelleme penceresi çıkar; tek tıkla düzeltilir. Ajanlar artık YDevDesk içinde çalıştıklarını ve devir araçlarını MCP talimatından öğrenir.",
      "Terminalde Alt ile kelime atlarken üst menü artık açılmıyor; editörde Ctrl+S her zaman kaydediyor.",
    ],
  },
  {
    version: "1.6.2",
    title: "VS Code renkleri, Prettier, yeni kısayollar ve Çalıştır düzeltmeleri",
    link: `${SITE_URL}/docs#editor`,
    items: [
      "Editör renklendirmesi artık VS Code Dark+ / Light+ ile birebir (TextMate gramerleri): string, fonksiyon, tip, değişken, JSX etiketi ayrı renklerde. Temalar theme.json içindeki editor.tokens ile istediği rengi değiştirebilir.",
      "Prettier gömülü: araç çubuğundaki sihirbaz düğmesi ya da Shift+Alt+F dosyayı biçimlendirir (JS, TS, JSON, CSS, HTML, Markdown, YAML). Girinti varsayılanı 4 boşluk.",
      "Yorum satırı: Ctrl+K Ctrl+C yorum yapar, Ctrl+K Ctrl+U kaldırır. Komut paleti Ctrl+Shift+P'ye taşındı.",
      "▶ Çalıştır artık ajan sekmesine yazmaz: ayrı bir \"Çalıştır\" terminali açar ve yeniden kullanır. Windows'ta PowerShell 5.1, pwsh ve cmd için ayrı komut üretilir (\"&&\" hatası giderildi).",
    ],
  },
  {
    version: "1.6.1",
    title: "Windows'ta sihirbazsız güncelleme, tema düzeltmeleri, Çalıştır ve sürükle-bırak",
    link: `${SITE_URL}/docs#themes`,
    items: [
      "Windows: \"Güncelle\" artık kurulum sihirbazı açmadan arka planda günceller ve uygulamayı kendiliğinden yeniden açar (macOS ve Linux gibi).",
      "Temalar: klasör adı tema kimliğinden farklı olsa da görsel yüklenir; eski temanın renkleri yeni temaya karışmaz; görselli temada panel opaklığı yazılmamışsa görsel görünür kalır. Ayarlar → Temalar'da \"Gözat\" ile görseli klasörden seçebilirsin.",
      "Açılır menüler (Ayarlar vb.) artık temanın renginde; Linux'ta beyaz kalmıyor.",
      "Editör araç çubuğunda ▶ Çalıştır: dosyayı kaydeder ve uzantısına göre terminalde çalıştırır.",
      "Dışarıdan dosya ya da klasörü pencereye sürükleyip bırakınca yeni sekmede açılır ve Explorer o klasöre geçer.",
      "Yeni kurulumda Explorer hazır gelir. Bilgi Ağı panelinde çok etiket artık listeyi kaplamaz (ilk 8 + \"+N\").",
    ],
  },
  {
    version: "1.6.0",
    title: "Kod editörü, menü çubuğu, dil seçimi ve editör eklentileri",
    link: `${SITE_URL}/docs#editor`,
    items: [
      "Dosya → Klasör Aç ile bir proje klasörü açılır. Explorer panelinde dosya ve klasör oluşturabilir, yeniden adlandırabilir (F2) ve silebilirsin: Delete çöp kutusuna taşır, Shift+Delete onaydan sonra kalıcı siler.",
      "Dosyalar terminallerle aynı alanda Monaco (VS Code motoru) editöründe açılır: satır numarası, renklendirme, Cmd/Ctrl+S ile kaydetme. Ajan dosyayı diskte değiştirirse editör yenilenir; sende kaydedilmemiş değişiklik varsa sormadan ezmez.",
      "Editördeki araç çubuğundan \"HEAD ile karşılaştır\" ile dosyanın git HEAD sürümüyle farkını yan yana gör ve oradan düzenlemeye devam et.",
      "HTML ve CSS'te Emmet (div.kart>h2+p, ul>li*3 sonra Tab) ve HTML'de etiket yazınca kapanış etiketinin otomatik eklenmesi.",
      "Menü çubuğu: macOS'ta sistem menüsü (tam ekranda fareyi yukarı götürünce açılır), Windows/Linux'ta başlık çubuğunda Dosya, Düzen, Görünüm, Oturum ve Yardım menüleri (Alt ile odaklanır). Modüller, Alanlar ve Ajan kurulumu artık bu menülerde; başlık çubuğu sadeleşti, Ctrl+K kutusu hep ortada.",
      "Arayüz dili: Ayarlar → Genel altından Türkçe ya da English seç. Yeni eklenen ekranlar iki dilde; eski ekranlar kademeli çevrilecek.",
      "Editör eklentileri: ~/.config/ydevdesk/extensions/<id>/extension.json ile yeni dil, TextMate grammar, snippet ve tema ekle. Eklentiler kod çalıştırmaz, yalnızca veridir. Görünüm → Modüller → Extensions panelinden yönetilir ve örnek eklenti oluşturulur.",
      "Yeni açılan modül paneli artık yeni bir sütun açıp diğer panellerin oranını bozmak yerine sağdaki modül grubuna sekme olarak eklenir.",
      "Dil sunucuları (LSP): C/C++ (clangd), Rust (rust-analyzer) ve Python için VS Code'daki gibi tamamlama (#include <std yazınca stdio.h), hover, imza yardımı, tanıma git ve hata işaretleri. Sunucu kuruluysa kullanılır; değilse Eklentiler panelindeki Kur tuşu kurulum komutunu görünür bir terminalde çalıştırır. Her sunucu ilk kullanımda senin onayınla başlar.",
      "Eklenti kütüphanesi: Eklentiler panelinden siteden eklenti indirilir (C/C++, Rust, Python ve Node'suz Python Fast/ty). Python eklentisi Node.js gerektirir; kurulumdan önce uyarılır.",
      "Sorunlar paneli: dil sunucularının hata ve uyarıları (tıklayınca dosya o satırda açılır) ve sunucu günlükleri. Durum çubuğunda hata/uyarı sayısı görünür. Çöken sunucu kendiliğinden yeniden başlar, üst üste çökerse Yeniden başlat tuşuyla elle başlatılır.",
      "Ayarlar → Sürüm altında geçmiş sürüm notları listelenir; Yardım → Sürüm Notları bu pencereyi istediğin an açar.",
    ],
  },
  {
    version: "1.5.1",
    title: "Bypass tuşu, pencere tuşu stili ve kurulum düzeltmeleri",
    items: [
      "\"Yeni oturum\" menüsünde Claude Code, AGY ve Codex satırlarının sağındaki şimşek tuşu oturumu bypass (tam yetki) modunda açar.",
      "Pencere tuşları Ayarlar → Temalar altından tek tıkla Mac (solda) ya da Windows (sağda − □ ×) stiline çevrilir.",
      "Ajan kurulumu artık Node/npm gerektirmez: AGY, Claude Code ve Codex resmi kurulum betikleriyle kurulur. M serisi Mac'lerdeki \"npm bulunamadı\" hatası bu yolla giderildi.",
      "Codex bypass bayrağı düzeltildi.",
      "Linux: tek satırlık install.sh'nin sessizce kapanması düzeltildi. .deb/.rpm kurulumlarında güncelleme artık dağıtım paketini indirir.",
      "Arch/CachyOS: AppImage artık eski libwayland kütüphanelerini taşımıyor; elle indirilen AppImage'da boş ekran önlemi kendiliğinden uygulanır; güncelleme sonrası yeniden başlatma düzeltildi.",
      "Bulut senkronu artık cihaza özel tema ve pencere ayarlarını silmez.",
    ],
  },
  {
    version: "1.5.0",
    title: "Modüler temalar, Ctrl+K komut paleti ve yeni site adresi",
    link: SITE_URL,
    items: [
      "Temalar artık sadece renk değil: arkaplan görseli (sığdırma, blur, karartma), panel ve terminal saydamlığı, terminal paleti, yazı boyutu ve imleç stili. Ayarlar → Temalar altındaki düzenleyicide canlı önizlenir.",
      "Kişisel ayarların temanın üstüne biner, tema dosyasına dokunmaz. \"Temaya sıfırla\" hepsini geri alır. \"Özel tema olarak kaydet\" görünümü ~/.config/ydevdesk/themes/<ad>/ klasörüne (theme.json + görsel) yazar.",
      "Dışarıdan tema ekleme aynen sürer: ~/.config/ydevdesk/themes/ içine <id>.json ya da görselli <id>/theme.json koy. Yeni alanlar (background, opacity, terminal_options) isteğe bağlıdır, eski temalar olduğu gibi çalışır. Görsel png/jpg/webp/gif, en çok 10 MB ve tema klasörünün içinde olmalı.",
      "Ctrl+K artık gerçek bir komut paleti: önek yazmadan komut, panel, tema, ayar, çalışma alanı ve eklenti ara; ↑↓ ve Enter ile çalıştır. Önekler: > terminal komutu, + YDevHub notu, ~ bilgi ağı kaydı, @ açık panellere git. Son kullandıkların üstte çıkar.",
      "Modüller manifestlerindeki commands alanıyla palete komut ekleyebilir. Kod yazmadan eklemek için ~/.config/ydevdesk/commands/ içine { title, command, subtitle, keywords, group, new_terminal } alanlı bir .json (nesne ya da dizi) bırak; Ayarlar → Komutlar altında klasörü açabilirsin. Çalışma dizini desteklenmiyor, gerekirse komuta cd ekle.",
      "Site GitHub Pages'ten ydevdesk.yagizpesker.com adresine taşındı. Uygulamadaki dokümantasyon bağlantıları yeni adrese gider.",
      "APT deposu kaldırıldı. Eski kaynağı sil: sudo rm /etc/apt/sources.list.d/ydevdesk.list && sudo apt update. Güncelleme için install.sh ya da GitHub Releases'ten .deb kullan.",
    ],
  },
  {
    version: "1.4.2",
    title: "Windows'ta oturum devam ettirme düzeldi",
    items: [
      "Windows'ta Oturumlar sekmesinden \"devam et\" ve bypass ile devam et artık çalışır. Önceden PowerShell \"'&&' is not a valid statement separator\" hatası veriyordu.",
      "Başlangıç komutu artık kabuğa göre çalıştırılır (PowerShell, pwsh, cmd). Klasöre geçiş başarısız olursa oturum yanlış dizinde başlatılmaz.",
    ],
  },
  {
    version: "1.4.1",
    title: "Eşzamanlı ajan oturumları artık karışmıyor",
    link: KNOWLEDGE_DOCS_URL,
    items: [
      "Aynı anda birden fazla AGY (Antigravity) oturumu açıkken her oturum ayrı görünür; girdi, çıktı ve bağlam sayıları oturuma özeldir. Araç Akışı da oturum başlığıyla gruplanır.",
      "Kurulum 1 — YDevDesk'in kendi AGY kota izlemesini kullananlar: yapman gereken bir şey yok. Betik açılışta otomatik güncellenir; değişiklik AGY'de bir tur geçince görünür.",
      "Kurulum 2 — Hiç AGY statusline'ı olmayanlar: Ajan Durumu → AGY → \"AGY Kota İzlemeyi Aç\" düğmesine bas.",
      "Kurulum 3 — Kendi AGY statusline komutu olanlar: Ajan Durumu → AGY altında çıkan \"Bağla\" düğmesine bas. Komutun aynen çalışır, settings.json yedeği alınır, \"Geri al\" ile özgün haline döner. (Şimdilik yalnızca macOS/Linux.)",
      "Bilgi Ağı kural bloğu zorunlu 3 adımlı forma sertleştirildi (işe başlarken oku, değişiklikten sonra kaydet, son yanıttan önce kontrol et). Güncellemek için Ayarlar → Bilgi Ağı → Ajanlara ekle'yi aç ve önizlemeden onayla.",
      "Not: AGY oturumlarının ayrışması için her açık AGY oturumunda bir tur (mesaj) geçmesi gerekir.",
    ],
  },
  {
    version: "1.4.0",
    title: "Ajanlara tek tıkla bağlan, güncelleme notları",
    link: KNOWLEDGE_DOCS_URL,
    items: [
      "Ayarlar → Bilgi Ağı → \"Ajanlara ekle\": Claude Code, Codex ve AGY için MCP kaydını ve genel kural bloğunu tek tıkla ekler. Yazmadan önce önizleme gösterir, yedek alır, istediğin zaman kaldırır.",
      "İngilizce ajan kural şablonları (CLAUDE.md, AGENTS.md, GEMINI.md) siteden indirilebilir.",
      "Sistemine ne eklediğimizi ve nasıl geri alacağını anlatan Bilgi Ağı rehberi sitede (Türkçe ve İngilizce).",
      "Yeni sürüm kurulduktan sonra ilk açılışta bu pencere gösterilir.",
    ],
  },
  {
    version: "1.3.0",
    title: "Bilgi Ağı: ajanlar için ortak hafıza",
    link: KNOWLEDGE_DOCS_URL,
    items: [
      "Ajan oturumları (Claude Code, Codex, AGY) yaptıkları işi kaydeder, sonraki oturumlar okur. YDevHub gerekmez, kayıtlar yerel SQLite'ta durur.",
      "Uygulamanın kendi dosyası MCP sunucusu olur (ydevdesk --mcp): knowledge_log ve knowledge_read araçları. Ayrı CLI kurmak gerekmez.",
      "Depolama: Yerel, YDevHub veya İkisi birden. Hub kapalıyken kayıtlar kuyruğa alınır, açılınca gönderilir.",
      "Çalışma izni: Kapalı, yalnızca uygulama açıkken veya her zaman.",
      "Bilgi Ağı paneli: arama, etiketle gezinme, yazan ajan rozeti.",
    ],
  },
];

/** Notun seçili dildeki başlığı ve maddeleri. */
export function localizedNote(n: ReleaseNote, lang: "tr" | "en"): { title: string; items: string[] } {
  return lang === "en" && n.en ? n.en : n;
}

const MAX_SHOWN = 3;

/** "1.10.0" > "1.2.9" olacak şekilde sayısal karşılaştırır; ön ek ve ek sürüm etiketleri yok sayılır. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** `last` sürümünden sonra ve `current` dahil olan notlar, en yeni başta, en çok 3 tane. */
export function notesSince(last: string | null, current: string, notes: ReleaseNote[] = RELEASE_NOTES): ReleaseNote[] {
  return notes
    .filter((n) => compareVersions(n.version, current) <= 0 && (last === null || compareVersions(n.version, last) > 0))
    .sort((x, y) => compareVersions(y.version, x.version))
    .slice(0, MAX_SHOWN);
}
