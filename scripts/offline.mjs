import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";

const dist = new URL("../dist/", import.meta.url);
const assets = (await readdir(new URL("assets/", dist))).sort();
const resources = ["index.html", "lago-di-braies.jpg", ...assets.map(name => `assets/${name}`)];
const hash = createHash("sha256");
for (const name of resources) hash.update(await readFile(new URL(name, dist)));
const version = hash.digest("hex").slice(0, 12);

await writeFile(new URL("offline.js", dist), `
const base = self.registration.scope;
const prefix = "spectral-imaging:" + base + ":";
const cacheName = prefix + ${JSON.stringify(version)};
const files = ${JSON.stringify(resources)}.map(file => new URL(file, base).href);
const index = new URL("index.html", base).href;
self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const url = event.request.url;
  if (event.request.method !== "GET" || !url.startsWith(base)) return;
  if (event.request.mode === "navigate") {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(index)).then(page => page || fetch(event.request)));
    return;
  }
  if (files.includes(url)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(url)).then(asset => asset || fetch(event.request)));
  }
});
`);
