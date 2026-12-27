import { getCurrentWindow } from "@tauri-apps/api/window";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { Overlay } from "./ui/Overlay";
import { RecorderBar, RecorderFrame } from "./ui/Recorder";
import "./ui/styles.css";

const { label } = getCurrentWindow();
const root = document.getElementById("root");
document.documentElement.dataset.window = label.replace(/-\d+$/, "");

function content() {
  if (label === "main") return <App />;
  if (label.startsWith("recorder-bar")) return <RecorderBar />;
  if (label.startsWith("recorder-frame")) return <RecorderFrame />;
  return <Overlay label={label} />;
}
if (root) createRoot(root).render(content());
