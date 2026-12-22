import { useSyncExternalStore } from "react";

export type Route = "estudio" | "gravacoes";
const read = (): Route => (location.hash.startsWith("#/gravacoes") ? "gravacoes" : "estudio");
const subscribe = (listener: () => void) => { addEventListener("hashchange", listener); return () => removeEventListener("hashchange", listener); };
export const useRoute = (): Route => useSyncExternalStore(subscribe, read);
