import { readdir, writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const root = "apps/web/dist";
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((e) =>
      e.isDirectory() ? walk(dir + "/" + e.name) : [dir + "/" + e.name],
    ),
  );
  return nested.flat();
}
const files = await walk(root);
const version = createHash("sha256")
  .update(await readFile(root + "/index.html"))
  .digest("hex")
  .slice(0, 12);
await writeFile(
  root + "/sw.js",
  `const CACHE='dd-${version}';const ASSETS=${JSON.stringify(files.map((p) => p.slice(root.length)))};
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('dd-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',e=>{if(e.data==='ACTIVATE')self.skipWaiting()});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
e.respondWith(caches.match(e.request).then(c=>c||fetch(e.request).catch(()=>e.request.mode==='navigate'?caches.match('/index.html'):Response.error())))});
`,
);
