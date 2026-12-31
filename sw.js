/* Static app-shell cache only: never cache API calls, external searches, HA data, or user responses. */
'use strict';
var CACHE_PREFIX = 'hermes-glute-shell-';
var CACHE_NAME = CACHE_PREFIX + '2.0.0';
var APP_FILES = [
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './data/cofid-foods.js',
  './data/workout-library.js'
];
var APP_URLS = APP_FILES.map(function (path) { return new URL(path, self.registration.scope).href; });

self.addEventListener('install', function (event) {
  // No skipWaiting: an existing page (and its drafts) keeps using its current worker.
  event.waitUntil(caches.open(CACHE_NAME).then(function (cache) { return cache.addAll(APP_URLS); }));
});

self.addEventListener('activate', function (event) {
  // No clients.claim: the new worker takes over only after old controlled tabs close.
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (key) { return key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME; }).map(function (key) { return caches.delete(key); }));
  }));
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  var scopeUrl = new URL(self.registration.scope);
  var indexUrl = new URL('./index.html', self.registration.scope);
  var isAppNavigation = request.mode === 'navigate' && !url.search && (url.pathname === scopeUrl.pathname || url.pathname === indexUrl.pathname);
  if (!isAppNavigation && APP_URLS.indexOf(url.href) < 0) return;
  event.respondWith(caches.open(CACHE_NAME).then(function (cache) {
    return cache.match(isAppNavigation ? indexUrl.href : request).then(function (cached) {
      if (cached) return cached;
      return fetch(request).then(function (response) {
        if (response && response.ok && response.type === 'basic') cache.put(request, response.clone());
        return response;
      });
    });
  }));
});
