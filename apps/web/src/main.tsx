import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Outlet, ScrollRestoration, createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { About } from "./About.tsx";
import { App } from "./App.tsx";
import "./styles.css";

function Root() {
  return (
    <>
      <Outlet />
      <ScrollRestoration />
    </>
  );
}

const router = createBrowserRouter([
  {
    Component: Root,
    children: [
      { index: true, Component: App },
      { path: "about", Component: About },
      // Unknown paths fall back to the chat rather than an error screen.
      { path: "*", Component: App },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
