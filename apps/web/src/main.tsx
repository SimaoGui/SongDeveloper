import "@fontsource-variable/instrument-sans/standard.css";
import "@fontsource/dm-mono/latin-400.css";
import "@fontsource/dm-mono/latin-500.css";
import "./styles/base.css";
import "./styles/estudio.css";
import "./styles/gravacoes.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";

createRoot(document.getElementById("raiz")!).render(<StrictMode><App /></StrictMode>);
