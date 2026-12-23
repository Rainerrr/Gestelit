// No caching or request interception. Notifications carry no business data.
self.addEventListener("push", (event) => {
  const { kind, path } = event.data?.json() || {};
  const target = [
    "/account/automations?preview=1",
    "/alerts",
    "/sales",
  ].includes(path)
    ? path
    : "/account/automations";
  event.waitUntil(
    self.registration.showNotification("Gestelit", {
      lang: "he",
      dir: "rtl",
      icon: "/brand/gestelit-logo.png",
      body:
        kind === "priority"
          ? "יש משימות שדורשות טיפול היום. לפתיחת הדוח היומי"
          : "יש התראה חדשה במערכת. לצפייה בפרטים",
      tag: kind === "priority" ? "daily" : "alert",
      data: target,
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data));
});
