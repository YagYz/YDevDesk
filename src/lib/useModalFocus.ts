import { useLayoutEffect, useRef } from "react";

/**
 * Pencere açıkken klavye odağını içeride tutar; yoksa tuşlar arkadaki terminale gider.
 * Dönen ref, `tabIndex={-1}` ve `data-overlay` taşıyan pencere köküne bağlanır.
 * `data-overlay` taşıyan başka katmanlar (komut paleti, üst pencere) odağı alabilir.
 */
export function useModalFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let restore = document.activeElement as HTMLElement | null;
    if (root.contains(restore)) restore = null; // autoFocus alan bir öğe zaten içeride
    else root.focus();

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-overlay]")) return;
      // Pencere açıkken yeni terminal açıldıysa kapanınca odak ona dönsün
      restore = target;
      root.focus();
    };
    document.addEventListener("focusin", onFocusIn);

    return () => {
      document.removeEventListener("focusin", onFocusIn);
      // Ertelenir: pencereyi kapatan tuşun keypress'i, odak hemen dönerse terminale yazılır.
      // Sırada başka pencere varsa odak denemesini o yakalar ve kapanırken geri verir.
      window.setTimeout(() => {
        const active = document.activeElement;
        const free = !active || active === document.body || active.closest("[data-overlay][tabindex]");
        if (restore?.isConnected && free) restore.focus();
      }, 0);
    };
  }, []);

  return ref;
}
