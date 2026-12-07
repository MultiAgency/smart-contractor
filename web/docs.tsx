import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { present } from "../src/present.ts";
import { DocsPage } from "./docs-page.tsx";
import "./styles.css";

createRoot(present(document.getElementById("root"), "the root element #root")).render(<StrictMode><DocsPage /></StrictMode>);
