// Public Workbox extension. Never fetch or persist private permit data here.
function permitNotice(value) {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
    ? value : "inbox";
}

self.addEventListener("push", (event) => {
  let message;
  try {
    message = event.data?.json();
  } catch {
    message = null;
  }
  const valid = message && typeof message.title === "string" && typeof message.tag === "string";
  event.waitUntil(self.registration.showNotification(valid ? message.title : "Permit to Work", {
    body: "Open Permit to Work to check the current status.",
    icon: "/icon-192.png",
    tag: valid ? message.tag : undefined,
    data: { notice: permitNotice(message?.notice) },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const notice = permitNotice(event.notification.data?.notice);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window" });
    const client = windows.find((entry) => ["/workspace", "/"].includes(new URL(entry.url).pathname));
    if (client) {
      const delivered = await new Promise((resolve) => {
        const channel = new MessageChannel();
        const finish = (received) => {
          clearTimeout(timer);
          channel.port1.close();
          resolve(received);
        };
        const timer = setTimeout(() => finish(false), 750);
        channel.port1.onmessage = (message) => finish(message.data === "received");
        try {
          client.postMessage({ type: "open-permit-notice", notice }, [channel.port2]);
        } catch {
          channel.port2.close();
          finish(false);
        }
      });
      if (delivered) {
        const focused = await client.focus().then(() => true, () => false);
        if (focused) return;
      }
    }
    const url = new URL("/workspace", self.location.origin);
    url.hash = new URLSearchParams({ notice }).toString();
    await self.clients.openWindow(url.href);
  })());
});
