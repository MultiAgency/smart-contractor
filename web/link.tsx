import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { present } from "../src/present.ts";
import { LinkPage } from "./link-page.tsx";
import "./styles.css";

createRoot(present(document.getElementById("root"), "the root element #root")).render(<StrictMode><LinkPage /></StrictMode>);
