import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { useRegisterSW } from "virtual:pwa-register/react";
import { Button } from "@/components/ui/button";
import "@fontsource-variable/source-sans-3";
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
  return (
    <>
      <Setup />
      {needsUpdate && (
        <footer className="pwa-update">
          <p>A new version is ready. Save your work before updating.</p>
          <Button type="button" variant="outline" onClick={() => void updateServiceWorker(true)}>
            Update now
          </Button>
        </footer>
      )}
    </>
  );
}

const router = createRouter({ routeTree: createRootRoute({ component: App }) });
const mount = document.getElementById("root");
if (!mount) throw new Error("Missing app mount");

createRoot(mount).render(
  <QueryClientProvider client={queryClient}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
