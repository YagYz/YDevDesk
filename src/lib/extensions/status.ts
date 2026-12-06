import { useSyncExternalStore } from "react";

/** Eklenti kaydı sırasında oluşan hatalar ve Monaco'ya kaydedilmiş eklentiler (Monaco'dan bağımsız hafif depo). */
type State = { errors: Record<string, string[]>; loaded: string[] };

let state: State = { errors: {}, loaded: [] };
const subs = new Set<() => void>();

function set(next: State) {
  state = next;
  subs.forEach((f) => f());
}

export function setExtensionErrors(id: string, errors: string[]) {
  set({ ...state, errors: { ...state.errors, [id]: errors } });
}

export function markExtensionLoaded(id: string) {
  if (!state.loaded.includes(id)) set({ ...state, loaded: [...state.loaded, id] });
}

export function getExtensionStatus(): State {
  return state;
}

export function useExtensionStatus(): State {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    getExtensionStatus,
    getExtensionStatus,
  );
}
