import { useLang, useT } from "../i18n/useT";
import { ExternalLink } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Modal } from "./Modal";
import { localizedNote, type ReleaseNote } from "../lib/releaseNotes";

export function ReleaseNoteSection({ note: n, showHeader = true }: { note: ReleaseNote; showHeader?: boolean }) {
  const t = useT();
  const { title, items } = localizedNote(n, useLang());
  return (
    <section className="space-y-1.5">
      {showHeader && (
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-[10px] text-[var(--accent)]">v{n.version}</span>
          <h3 className="font-semibold text-[var(--txt-main)]">{title}</h3>
        </div>
      )}
      <ul className="list-disc pl-4 space-y-1 text-[var(--txt-muted)] leading-relaxed">
        {items.map((it) => (
          <li key={it}>{it}</li>
        ))}
      </ul>
      {n.link && (
        <button
          type="button"
          onClick={() => openUrl(n.link as string).catch(() => {})}
          className="inline-flex items-center gap-1 text-[10px] text-[var(--accent)] hover:underline cursor-pointer"
        >
          <ExternalLink className="w-3 h-3" /> {t("notes.details")}
        </button>
      )}
    </section>
  );
}

export function ReleaseNotesModal({
  notes,
  onClose,
  onOpenKnowledgeSettings,
}: {
  notes: ReleaseNote[];
  onClose: () => void;
  onOpenKnowledgeSettings: () => void;
}) {
  const t = useT();
  if (notes.length === 0) return null;
  const latest = notes[0];
  return (
    <Modal title={t("notes.title", { v: latest.version })} onClose={onClose} width={520}>
      <div className="space-y-4 text-xs">
        {notes.map((n) => (
          <ReleaseNoteSection key={n.version} note={n} />
        ))}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenKnowledgeSettings();
            }}
            className="px-3 py-1.5 rounded-md border border-[var(--border)] text-[11px] cursor-pointer hover:border-[var(--accent)]/50"
          >
            {t("notes.openKnowledge")}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md bg-[var(--accent)] text-black text-[11px] font-medium cursor-pointer"
          >
            {t("common.ok")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
