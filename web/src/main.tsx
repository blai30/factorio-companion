import { createRoot } from "react-dom/client";
import { loadNames } from "./api.ts";
import { App } from "./App.tsx";
import "./styles.css";

await loadNames();
createRoot(document.getElementById("root")!).render(<App />);
