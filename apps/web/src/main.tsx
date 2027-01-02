import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { useRegisterSW } from "virtual:pwa-register/react";
import { Button } from "@/components/ui/button";
import "@fontsource-variable/source-sans-3";
import "@fontsource/ibm-plex-mono/latin-500.css";
import { setupQueryOptions } from "./setup-status";
import { validateWorkspaceSearch } from "./workspace-search";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 0 } },
});

function App() {
  const {
    needRefresh: [needsUpdate],
    updateServiceWorker,
  } = useRegisterSW();
  return (
    <div className="setup-app">
      <Outlet />
      {needsUpdate && (
        <footer className="pwa-update">
          <p>A new version is ready. Save your work before updating.</p>
          <Button type="button" variant="outline" onClick={() => void updateServiceWorker(true)}>
            Update now
          </Button>
        </footer>
      )}
    </div>
  );
}

const rootRoute = createRootRoute({ component: App });
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "plant",
  component: lazyRouteComponent(() => import("./setup"), "Setup"),
  loader: () => {
    void queryClient.prefetchQuery(setupQueryOptions);
  },
  staleTime: Infinity,
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: () => (
    <main className="setup">
      <p role="status">Checking the plant server…</p>
    </main>
  ),
});
const indexRoute = createRoute({ getParentRoute: () => setupRoute, path: "/" });
const onboardingRoute = createRoute({ getParentRoute: () => setupRoute, path: "/onboarding" });
const workspaceRoute = createRoute({
  getParentRoute: () => setupRoute,
  path: "/workspace",
  validateSearch: validateWorkspaceSearch,
});
const activationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/user-activation",
  component: lazyRouteComponent(() => import("./user-activation"), "UserActivation"),
});
const router = createRouter({
  routeTree: rootRoute.addChildren([
    setupRoute.addChildren([indexRoute, onboardingRoute, workspaceRoute]),
    activationRoute,
  ]),
  defaultPreloadStaleTime: 0,
});
const mount = document.getElementById("root");
if (!mount) throw new Error("Missing app mount");

const root = createRoot(mount);
const viewport = window.visualViewport;
if (viewport) {
  const style = document.documentElement.style;
  // Fixed overlays follow the visible area when the keyboard resizes only that viewport.
  const syncViewport = () => {
    if (viewport.scale !== 1) {
      style.removeProperty("--viewport-height");
      style.removeProperty("--viewport-top");
      return;
    }
    style.setProperty("--viewport-height", `${viewport.height}px`);
    style.setProperty("--viewport-top", `${viewport.offsetTop}px`);
  };
  syncViewport();
  viewport.addEventListener("resize", syncViewport);
  viewport.addEventListener("scroll", syncViewport);
  import.meta.hot?.dispose(() => {
    viewport.removeEventListener("resize", syncViewport);
    viewport.removeEventListener("scroll", syncViewport);
  });
}

if (import.meta.env.DEV && window.location.pathname.replace(/\/$/, "") === "/design-system") {
  void import("./design-system").then(({ DesignSystem }) => root.render(<DesignSystem />));
} else {
  root.render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}
