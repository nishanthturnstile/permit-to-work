import { useEffect, useState } from "react";
import { managePhoneAlerts } from "@ptw/api-client";
import { Button } from "@/components/ui/button";

function subscriptionKeys(subscription?: PushSubscription | null) {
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

async function inspectPhone(employeeId: string, publicKey: string, signal?: AbortSignal) {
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

function supportsPhoneAlerts() {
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

export function PhoneAlerts({ publicKey, employeeId }: { publicKey?: string; employeeId: string }) {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const supported = supportsPhoneAlerts();
  const appleMobile =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const install = appleMobile && !matchMedia("(display-mode: standalone)").matches;

  useEffect(() => {
    if (!publicKey || !supported || install) return;
    const controller = new AbortController();
    const refresh = () =>
      void inspectPhone(employeeId, publicKey, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          if (!result) throw new Error();
          setEnabled(result.enabled);
          setRegistration(result.worker);
          setFeedback("");
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setFeedback("Could not check this device. Reopen the app and try again.");
        });
    refresh();
    navigator.serviceWorker.addEventListener("controllerchange", refresh);
    return () => {
      controller.abort();
      navigator.serviceWorker.removeEventListener("controllerchange", refresh);
    };
  }, [employeeId, publicKey, supported, install]);

  async function change(action: "enable" | "disable" | "test") {
    if (!registration || !publicKey) return;
    setBusy(true);
    setFeedback("");
    try {
      const subscription =
        action === "enable"
          ? await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: publicKey,
            })
          : await registration.pushManager.getSubscription();
      if (!subscription) {
        setEnabled(false);
        throw new Error();
      }
      const result = await managePhoneAlerts({
        action,
        employeeId,
        endpoint: subscription.endpoint,
        keys: action === "enable" ? subscriptionKeys(subscription) : undefined,
      });
      if (result.status !== 200) {
        setFeedback(result.data.title);
        return;
      }
      setEnabled(result.data.enabled);
      if (action === "disable") await clearPhoneAlerts();
      if (action === "test") setFeedback("Test queued. Check this device’s notifications.");
    } catch {
      setFeedback("Could not update phone alerts. Check this device’s permissions and try again.");
    } finally {
      setBusy(false);
    }
  }

  const unavailable = !publicKey
    ? "Phone alerts are off for this installation. In-app notifications still work."
    : install
      ? "Add Permit to Work to the Home Screen, then open it there to enable alerts."
      : !supported
        ? "This browser does not support phone alerts."
        : Notification.permission === "denied"
          ? "Allow notifications in your device settings, then reopen the app."
          : "";
  return (
    <div className="grid gap-3 px-5 text-base">
      <p>
        {unavailable ||
          "Get alerts for assigned reviews, changes, decisions, holds and outstanding closures. Sign-out or session expiry stops alerts on this device."}
      </p>
      {!unavailable &&
        (enabled ? (
          <>
            <Button disabled={busy} onClick={() => void change("test")}>
              Send test alert
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void change("disable")}>
              Turn off alerts on this device
            </Button>
          </>
        ) : (
          <Button disabled={!registration || busy} onClick={() => void change("enable")}>
            Enable alerts on this phone
          </Button>
        ))}
      {feedback && <p role="status">{feedback}</p>}
    </div>
  );
}
