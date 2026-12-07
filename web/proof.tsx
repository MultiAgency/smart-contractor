import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Proof } from "./proof-page.tsx";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<StrictMode><Proof /></StrictMode>);
