import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { useRegisterSW } from "virtual:pwa-register/react";
import { Button } from "@/components/ui/button";
import "@fontsource-variable/source-sans-3";
import "@fontsource/ibm-plex-mono/latin-500.css";
import { UserActivation } from "./user-activation";
import { Setup } from "./setup";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 0 } },
});

function App() {
  const {
    needRefresh: [needsUpdate],
    updateServiceWorker,
  } = useRegisterSW();
  const activatingUser = useLocation({
    select: (location) => location.pathname === "/user-activation",
  });
  return (
    <div className="setup-app">
      {activatingUser ? <UserActivation /> : <Setup />}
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
const onboardingRoute = createRoute({ getParentRoute: () => rootRoute, path: "/onboarding" });
const workspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workspace",
  validateSearch: (search: Record<string, unknown>) => {
    const permit = search.permit;
    const revision = Number(search.revision);
    const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
    const work =
      typeof permit === "string" &&
      id.test(permit) &&
      Number.isInteger(revision) &&
      revision > 0 &&
      revision <= 999999999
        ? { permit, revision }
        : {};
    const vehicle =
      typeof search.vehicle === "string" && (id.test(search.vehicle) || search.vehicle === "new")
        ? search.vehicle
        : undefined;
    const fromVehicle =
      typeof search.fromVehicle === "string" && id.test(search.fromVehicle)
        ? search.fromVehicle
        : undefined;
    const requestView =
      search.requestView === "drafts" || search.requestView === "progress"
        ? search.requestView
        : undefined;
    const returnedDraft =
      typeof search.returnedDraft === "string" && id.test(search.returnedDraft)
        ? search.returnedDraft
        : undefined;
    const notificationQueue =
      search.notificationQueue === "reviews" || search.notificationQueue === "requests"
        ? search.notificationQueue
        : undefined;
    return {
      ...work,
      vehicle,
      fromVehicle,
      requestView,
      returnedDraft,
      notificationQueue,
      changed: search.changed === true || undefined,
    };
  },
});
const activationRoute = createRoute({ getParentRoute: () => rootRoute, path: "/user-activation" });
const router = createRouter({
  routeTree: rootRoute.addChildren([onboardingRoute, workspaceRoute, activationRoute]),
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
