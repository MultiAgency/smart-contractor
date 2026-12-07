import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { present } from "../src/present.ts";
import { Root } from "./root.tsx";
import "./styles.css";

createRoot(present(document.getElementById("root"), "the root element #root")).render(<StrictMode><Root /></StrictMode>);
