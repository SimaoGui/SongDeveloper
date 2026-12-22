import { useRoute } from "./route.ts";

export function Brand() {
  const route = useRoute();
  return (
    <div className="marca">
      <span className="marca-nome" translate="no">
        <svg viewBox="0 0 34 20" width="34" height="20" aria-hidden="true"><path d="M2 12c4 0 4-9 8-9s4 14 8 14 4-14 8-14 3 8 6 8" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        SongDeveloper
      </span>
      <nav aria-label="Telas">
        <a href="#/" aria-current={route === "estudio" ? "page" : undefined}>Estúdio</a>
        <a href="#/gravacoes" aria-current={route === "gravacoes" ? "page" : undefined}>Gravações</a>
      </nav>
    </div>
  );
}
