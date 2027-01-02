import { useEffect } from "react";
import { managePhoneAlerts } from "@ptw/api-client";

export function subscriptionKeys(subscription?: PushSubscription | null) {
  const keys = subscription?.toJSON().keys;
  return keys?.auth && keys.p256dh ? { auth: keys.auth, p256dh: keys.p256dh } : undefined;
}

function usesKey(subscription: PushSubscription, publicKey: string) {
  const key = subscription.options.applicationServerKey;
  return (
    key !== null &&
    btoa(String.fromCharCode(...new Uint8Array(key)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "") === publicKey
  );
}

export async function inspectPhone(employeeId: string, publicKey: string, signal?: AbortSignal) {
  const worker = await navigator.serviceWorker.getRegistration();
  if (!worker?.active) return;
  const stored = await worker.pushManager.getSubscription();
  if (stored && !usesKey(stored, publicKey)) await stored.unsubscribe();
  const subscription =
    Notification.permission === "granted" && stored && usesKey(stored, publicKey)
      ? stored
      : undefined;
  const result = await managePhoneAlerts(
    {
      action: "reconcile",
      employeeId,
      endpoint: subscription?.endpoint,
      keys: subscriptionKeys(subscription),
    },
    { signal },
  );
  if (result.status !== 200) throw new Error(result.data.title);
  return { worker, enabled: result.data.enabled };
}

export function supportsPhoneAlerts() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function usePhoneAlertReconciliation(employeeId: string, publicKey?: string) {
  useEffect(() => {
    if (!publicKey || !supportsPhoneAlerts()) return;
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState === "visible")
        void inspectPhone(employeeId, publicKey, controller.signal).catch(() => {});
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    navigator.serviceWorker.addEventListener("controllerchange", refresh);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      navigator.serviceWorker.removeEventListener("controllerchange", refresh);
    };
  }, [employeeId, publicKey]);
}

export async function clearPhoneAlerts() {
  const worker = await navigator.serviceWorker?.getRegistration();
  if (!worker) return;
  for (const alert of await worker.getNotifications()) alert.close();
  const subscription = await worker.pushManager?.getSubscription();
  await subscription?.unsubscribe();
}
