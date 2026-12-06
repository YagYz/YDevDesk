const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/**
 * `>` yazıldıktan sonra imlecin solundaki metin (`<div class="a">`) açılış etiketiyle bitiyorsa
 * eklenecek kapanış etiketini (`</div>`) döner; kendini kapatan, boş (void) ya da kapanış etiketinde null.
 */
export function closingTagFor(textBeforeCursor: string): string | null {
  const m = /<([A-Za-z][\w:.-]*)(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?>$/.exec(textBeforeCursor);
  if (!m) return null;
  if (textBeforeCursor.endsWith("/>")) return null;
  const name = m[1];
  if (VOID_TAGS.has(name.toLowerCase())) return null;
  return `</${name}>`;
}
