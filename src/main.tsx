import React from "react";
import ReactDOM from "react-dom/client";
import "./i18n/config";
import "./index.css";
import { AppLayout } from "./components/layout/AppLayout";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppLayout />
  </React.StrictMode>
);
