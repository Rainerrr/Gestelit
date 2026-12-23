export const api = "/api/account/automations";
export async function updateDelivery(payload: unknown) {
  const response = await fetch(api, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("SAVE_FAILED");
  return response.json();
}
export function pushSupported() {
  return (
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}
export async function currentDevice() {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration?.pushManager.getSubscription() ?? null;
}
export async function detachDevice() {
  const device = await currentDevice();
  if (device) {
    try {
      await updateDelivery({
        action: "unsubscribe",
        endpoint: device.endpoint,
      });
    } finally {
      await device.unsubscribe();
    }
  }
}
export async function subscribeDevice(key: string) {
  if ((await Notification.requestPermission()) !== "granted")
    throw Error("DENIED");
  await navigator.serviceWorker.register("/gestelit-sw.js", { scope: "/" });
  const registration = await navigator.serviceWorker.ready;
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  const applicationServerKey = Uint8Array.from(atob(base64), (c) =>
    c.charCodeAt(0),
  );
  const existing = await registration.pushManager.getSubscription();
  if (existing) await existing.unsubscribe();
  const device = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
  try {
    await updateDelivery({
      action: "subscribe",
      subscription: device.toJSON(),
    });
  } catch (error) {
    await device.unsubscribe();
    throw error;
  }
}
