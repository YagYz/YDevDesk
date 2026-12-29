import { useEffect, useState } from "react";
import { useT } from "../i18n/useT";
import { isMac } from "../lib/platform";
import { installNativeMenu } from "./nativeMenu";
import { useMenu } from "./MenuProvider";
import { useGlobalShortcuts, useScopedShortcuts } from "./useGlobalShortcuts";
import { useSettings } from "../context/SettingsContext";

/**
 * Menüyle ilgili yan etkiler: Mac'te sistem menüsünü (yeniden) kurar; Win/Linux'ta genel kısayol dinleyicisini çalıştırır.
 */
export function MenuEffects() {
  const { groups, registry } = useMenu();
  const t = useT();
  const [tick, setTick] = useState(0);

  const { settings } = useSettings();

  useGlobalShortcuts(groups, registry, !isMac);
  useScopedShortcuts(settings.keybindings, registry);

  // Yeni komut kaydedilince (örn. editör paneli açılınca) devre dışı öğeler etkinleşsin.
  useEffect(() => registry.onChange(() => setTick((n) => n + 1)), [registry]);

  useEffect(() => {
    if (!isMac) return;
    const id = window.setTimeout(() => {
      installNativeMenu(groups, registry, t).catch((e) => console.error("Sistem menüsü kurulamadı", e));
    }, 50);
    return () => window.clearTimeout(id);
  }, [groups, registry, t, tick]);

  return null;
}
