/**
 * Alt menü çubuğu (tek Alt dokunuşu ve Alt+<harf> hatırlatıcıları) olayı işlemeli mi?
 * Terminal (xterm) odaktayken hayır: Alt+←/→, Alt+B/F, Alt+D gibi kabuk/ajan kısayolları
 * (kelime atlama, kelime silme) menüyü açmadan doğrudan terminale gitmeli.
 * `useGlobalShortcuts` ile aynı kural.
 */
export function altMenuAllowed(target: unknown): boolean {
  const closest = (target as { closest?: (sel: string) => unknown } | null)?.closest;
  if (typeof closest !== "function") return true;
  return !closest.call(target, ".xterm");
}
