// Loaded only by the watched LAN preview.
const revision = document.currentScript.src.split("?")[1];
async function checkPreview() {
  try {
    const response = await fetch("/preview-revision.txt", { cache: "no-store" });
    const next = await response.text();
    if (
      response.ok &&
      /^\d+$/.test(next) &&
      next !== revision &&
      window.dispatchEvent(new Event("ptw:before-preview-reload", { cancelable: true }))
    ) {
      location.reload();
      return;
    }
  } catch {
    /* The preview may be restarting. */
  }
  setTimeout(checkPreview, 1000);
}
async function startPreview() {
  if ("serviceWorker" in navigator) {
    const worker = await navigator.serviceWorker.getRegistration("/");
    if (worker) await worker.unregister();
  }
}
startPreview().finally(checkPreview);
