export type ExternalAction = "none" | "reload" | "conflict" | "deleted";

/** Diskteki dosya durumuna göre editörün ne yapacağını belirler (saf mantık). */
export function decideExternalChange(s: {
  dirty: boolean;
  knownMtime: number;
  diskMtime: number | null;
}): ExternalAction {
  if (s.diskMtime === null) return "deleted";
  if (s.diskMtime === s.knownMtime) return "none";
  return s.dirty ? "conflict" : "reload";
}
