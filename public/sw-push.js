/* eslint-disable no-restricted-globals */
// Push notification & App Badging handlers imported by Workbox generateSW (`vite.config.ts`).

self.addEventListener('push', function (event) {
  var data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { body: event.data.text() };
    }
  }
  var title = data.title || 'WanderGrid';
  var options = {
    body: data.body || '',
    icon: '/app-icon-192.png',
    badge: '/favicon-32x32.png',
    tag: data.tag || 'wandergrid-alert',
    data: { url: data.url || '/' },
  };
  var tasks = [self.registration.showNotification(title, options)];
  if (typeof data.badge === 'number' && self.navigator && typeof self.navigator.setAppBadge === 'function') {
    tasks.push(
      data.badge > 0
        ? self.navigator.setAppBadge(data.badge).catch(function () {})
        : self.navigator.clearAppBadge().catch(function () {})
    );
  }
  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var targetUrl = (event.notification.data && event.notification.data.url) || '/';
  if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
    self.navigator.clearAppBadge().catch(function () {});
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clients) {
      for (var i = 0; i < clients.length; i++) {
        var client = clients[i];
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl) {
            return client.navigate(targetUrl).catch(function () { return client; });
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
