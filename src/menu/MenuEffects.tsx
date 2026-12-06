import { isMac } from "../lib/platform";
import { useMenu } from "./MenuProvider";
import { useGlobalShortcuts } from "./useGlobalShortcuts";

/** Menüyle ilgili yan etkiler: Win/Linux'ta genel kısayol dinleyicisi (Mac'te native menü). */
export function MenuEffects() {
  const { groups, registry } = useMenu();
  useGlobalShortcuts(groups, registry, !isMac);
  return null;
}
