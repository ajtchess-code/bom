// Do not cache authenticated pages or intercept dashboard requests.
self.addEventListener("push", event => {
  const {title, body, battle} = event.data.json();
  event.waitUntil(self.registration.showNotification(title, {
    body, icon: "/branding/defaults/icon-192.png", tag: "pb-" + battle, data: {battle}
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const id = event.notification.data.battle;
  if (/^[a-f0-9-]{36}$/i.test(id)) {
    event.waitUntil(self.clients.openWindow("/dashboard/port-battles?battle=" + id));
  }
});
