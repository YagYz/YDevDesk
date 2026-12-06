/** Çalışma zamanı platformu. Geliştirme ortamında `localStorage["ydesk.forcePlatform"]` = `mac` | `other` ile zorlanabilir. */
function detectIsMac(): boolean {
  try {
    const forced = localStorage.getItem("ydesk.forcePlatform");
    if (forced === "mac") return true;
    if (forced === "other") return false;
  } catch {
    /* localStorage erişilemez */
  }
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

export const isMac: boolean = detectIsMac();
