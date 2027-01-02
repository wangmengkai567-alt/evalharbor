import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { AccountGate } from "./components/AccountGate";
import "./styles/fonts.css";
import "./styles/app.css";
import "./styles/console.css";
import "./styles/dashboard.css";
import "./styles/evaluation-workspace.css";
import "./styles/task-workspaces.css";
import "./styles/motion.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {window.Config?.authenticationEnabled ? (
      <AccountGate><App /></AccountGate>
    ) : <App />}
  </StrictMode>,
);
