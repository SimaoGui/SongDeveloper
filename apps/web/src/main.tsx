import "@fontsource-variable/instrument-sans";
import "./styles/estudio.css";
import "./styles/complementos.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";

createRoot(document.getElementById("raiz")!).render(<StrictMode><App /></StrictMode>);
