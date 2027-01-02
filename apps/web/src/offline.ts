let pending = false;
let delay = 2000;
let timer: number | undefined;
const attemptKey = "ptw-outage-reload";

function schedule() {
  clearTimeout(timer);
  timer = window.setTimeout(() => void check(), delay);
  delay = Math.min(delay * 2, 15000);
}

async function check(manual = false) {
  if (pending || document.visibilityState !== "visible") return;
  pending = true;
  try {
    const response = await fetch("/api/health/ready", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(3500),
    });
    if (response.ok && (await response.json()).ready === true) {
      try {
        const last = Number(sessionStorage.getItem(attemptKey));
        if (!manual && Date.now() - last < 15000) {
          schedule();
          return;
        }
        sessionStorage.setItem(attemptKey, String(Date.now()));
      } catch {
        if (!manual) return;
      }
      if (location.pathname === "/offline.html") location.replace("/");
      else location.reload();
      return;
    }
  } catch {
    // The public outage screen also covers local DNS, TLS and Wi-Fi failures.
  } finally {
    pending = false;
  }
  schedule();
}

document.getElementById("check-connection")?.addEventListener("click", (event) => {
  event.preventDefault();
  delay = 2000;
  void check(true);
});
window.addEventListener("online", () => void check());
document.addEventListener("visibilitychange", () => void check());
schedule();
