import { ThemeToggle } from "./components/ThemeToggle";
import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { ConfirmProvider } from "./components/ConfirmDialog";
import { ToastProvider } from "./components/ToastProvider";
import "./legacy.css";
import "./styles.css";

const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 0 } } });
const basename = window.location.pathname === "/migration" || window.location.pathname.startsWith("/migration/") ? "/migration" : "/";
ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode><QueryClientProvider client={client}><BrowserRouter basename={basename}><ToastProvider><ConfirmProvider><App /><ThemeToggle /></ConfirmProvider></ToastProvider></BrowserRouter></QueryClientProvider></React.StrictMode>);
