export type MonacoContentChange = {
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number };
  rangeLength?: number;
  text: string;
};

export type LspContentChange = {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  text: string;
};

/**
 * Bir Monaco olayındaki değişiklikler eski belgeye göre verilir; LSP ise sırayla uygulandığını varsayar.
 * Belge sonundan başına sıralarsak sonraki değişikliklerin konumları öncekilerden etkilenmez.
 */
export function buildIncrementalChanges(changes: MonacoContentChange[]): LspContentChange[] {
  return [...changes]
    .sort((a, b) => b.range.startLineNumber - a.range.startLineNumber || b.range.startColumn - a.range.startColumn)
    .map((c) => ({
      range: {
        start: { line: c.range.startLineNumber - 1, character: c.range.startColumn - 1 },
        end: { line: c.range.endLineNumber - 1, character: c.range.endColumn - 1 },
      },
      text: c.text,
    }));
}

/** Belge başına artan sürüm numarası (`didOpen` 1'den başlar). */
export class DocVersions {
  private readonly v = new Map<string, number>();
  open(uri: string): number {
    this.v.set(uri, 1);
    return 1;
  }
  bump(uri: string): number {
    const n = (this.v.get(uri) ?? 0) + 1;
    this.v.set(uri, n);
    return n;
  }
  close(uri: string): void {
    this.v.delete(uri);
  }
}
