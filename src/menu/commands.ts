export type CommandHandler = () => void | Promise<void>;

type Entry = { run: CommandHandler; enabled?: () => boolean };

/** Menü, kısayol ve (ileride) eklentilerin ortak kullandığı komut tablosu: komut kimliği → işlev. */
export class CommandRegistry {
  private readonly entries = new Map<string, Entry>();

  register(id: string, run: CommandHandler, enabled?: () => boolean): void {
    this.entries.set(id, { run, enabled });
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  isEnabled(id: string): boolean {
    const e = this.entries.get(id);
    return !!e && (e.enabled ? e.enabled() : true);
  }

  async run(id: string): Promise<void> {
    const e = this.entries.get(id);
    if (!e || !this.isEnabled(id)) return;
    await e.run();
  }
}
