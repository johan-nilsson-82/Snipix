import { getCurrentWindow } from "@tauri-apps/api/window";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { Overlay } from "./ui/Overlay";
import "./ui/styles.css";

const { label } = getCurrentWindow();
const root = document.getElementById("root");
if (root) createRoot(root).render(label === "main" ? <App /> : <Overlay label={label} />);
