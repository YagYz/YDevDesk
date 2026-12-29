import { useEffect, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { useT } from "../i18n/useT";
import { isMac } from "../lib/platform";
import { formatAccel } from "../menu/accelerator";
import { accelFromEvent, accelOf, checkAccel, shortcutDefs, shortcutRecording, type Keybindings } from "../menu/keybindings";

const iconBtn = "p-1 rounded-md text-[var(--txt-dim)] hover:text-[var(--txt-main)] hover:bg-[var(--surface-raised)] disabled:invisible";

export function KeybindingsSettings({ value, onChange }: { value: Keybindings; onChange: (next: Keybindings) => void }) {
  const t = useT();
  const [recording, setRecording] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const defs = shortcutDefs(isMac);

  useEffect(() => {
    shortcutRecording.active = recording !== null;
    return () => {
      shortcutRecording.active = false;
    };
  }, [recording]);

  const set = (id: string, accel: string | undefined) => {
    const next = { ...value };
    const def = defs.find((d) => d.id === id);
    if (accel === undefined || accel === def?.accel) delete next[id];
    else next[id] = accel;
    setError(null);
    onChange(next);
  };

  // Varsayılana dönüş, o tuşu bu arada başka komut aldıysa çakışır
  const tryAssign = (id: string, accel: string, apply: () => void) => {
    const problem = accel ? checkAccel(id, accel, value, isMac) : null;
    if (!problem) return apply();
    const key = formatAccel(accel, isMac);
    setError({
      id,
      text:
        problem.kind === "conflict"
          ? t("keys.err.conflict", { key, name: t(problem.def.labelKey) })
          : t(`keys.err.${problem.kind}`, { key }),
    });
  };

  const onKeyDown = (id: string) => (e: React.KeyboardEvent) => {
    if (recording !== id) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      setRecording(null);
      return;
    }
    const accel = accelFromEvent(e, isMac);
    if (!accel) return;
    setRecording(null);
    tryAssign(id, accel, () => set(id, accel));
  };

  return (
    <div className="space-y-2.5">
      <p className="text-[11px] text-[var(--txt-muted)]">{t("keys.hint")}</p>
      <div className="rounded-xl border border-[var(--border)] divide-y divide-[var(--border)]">
        {defs.map((d) => {
          const accel = accelOf(d, value);
          const active = recording === d.id;
          return (
            <div key={d.id} className="px-3 py-1.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="flex-1 min-w-0 truncate">{t(d.labelKey)}</span>
                <span className="text-[10px] text-[var(--txt-dim)]">{t(`keys.scope.${d.scope}`)}</span>
                <button
                  type="button"
                  aria-label={`${t(d.labelKey)}: ${accel ? formatAccel(accel, isMac) : t("keys.none")}`}
                  onClick={() => {
                    setError(null);
                    setRecording(active ? null : d.id);
                  }}
                  onKeyDown={onKeyDown(d.id)}
                  onKeyUp={(e) => active && e.stopPropagation()}
                  onBlur={() => active && setRecording(null)}
                  className={`w-36 shrink-0 rounded-md border px-2 py-1 font-mono text-[11px] outline-none ${
                    active
                      ? "border-[var(--accent)] text-[var(--accent)]"
                      : "border-[var(--border)] bg-[var(--bg)] text-[var(--txt-main)] hover:border-[var(--accent)]/50"
                  }`}
                >
                  {active ? t("keys.press") : accel ? formatAccel(accel, isMac) : t("keys.none")}
                </button>
                <button type="button" className={iconBtn} title={t("keys.clear")} disabled={!accel} onClick={() => set(d.id, "")}>
                  <X className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  className={iconBtn}
                  title={t("keys.reset")}
                  disabled={value[d.id] === undefined}
                  onClick={() => tryAssign(d.id, d.accel, () => set(d.id, undefined))}
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
              {error?.id === d.id && <p className="mt-1 text-[10px] text-[var(--err)]">{error.text}</p>}
            </div>
          );
        })}
      </div>
      <button
        type="button"
        disabled={Object.keys(value).length === 0}
        onClick={() => {
          setError(null);
          onChange({});
        }}
        className="px-2.5 py-1 rounded-lg text-[11px] border border-[var(--border)] text-[var(--txt-muted)] hover:text-[var(--txt-main)] hover:bg-[var(--surface-raised)] disabled:opacity-40"
      >
        {t("keys.resetAll")}
      </button>
      <p className="text-[10px] text-[var(--txt-dim)]">{t("keys.wheelHint")}</p>
      <p className="text-[10px] text-[var(--txt-dim)]">{t("keys.fixedHint")}</p>
    </div>
  );
}
