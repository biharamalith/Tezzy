import React from "react";
import ReactDOM from "react-dom/client";

import "./app/theme.css";
import ErrorBoundary from "./app/ErrorBoundary";
import Layout from "./app/layout";
import { initTheme } from "./app/theme";

// Before the first render, so the app never flashes the wrong theme.
initTheme();

const rootElement = document.getElementById("root");

if (rootElement) {
	ReactDOM.createRoot(rootElement).render(
		<ErrorBoundary>
			<Layout />
		</ErrorBoundary>
	);
}
