import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { present } from "../src/present.ts";
import { Proof } from "./proof-page.tsx";
import "./styles.css";

createRoot(present(document.getElementById("root"), "the root element #root")).render(<StrictMode><Proof /></StrictMode>);
