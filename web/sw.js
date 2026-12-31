const prefix = 'blueprint-live-static-' + self.registration.scope + '-';
const CACHE = prefix + "9c3dd219d1161550";
self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) {
            if (key.startsWith(prefix) && key !== CACHE) await caches.delete(key);
        }
        await self.clients.claim();
    })());
});
const root = new URL('../', self.location);
self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(['./index.html', './app.webmanifest', './icon.png', './icon-512.png', './maskable.png', './local.css', "../live-chunk-253NS35P.js", "../live-75YSG6TC.js", "../live-web-ZAN74HVH.js", "../live-chunk-KOOHZYNH.js", "../live-chunk-USSVIEXI.js", "../live-chunk-EJM2HM3Z.js", "../live-chunk-ALZMLHNL.js", "../live-chunk-ANKQQXJO.js", "../live-chunk-GOG7MIBP.js", "../live-chunk-53ZHI27Z.js", "../live-chunk-KE3F4NKI.js", "../live-chunk-7CZGGLOU.js", "../live-chunk-PXCCK45B.js", "../live-chunk-EXM5NQEG.js", "../live-chunk-2PL2T4XB.js", "../live-chunk-SEDXYSSU.js", "../live-chunk-ZBOW3WBC.js", "../live-chunk-A6HW6G4N.js", "../live-chunk-HTUMZNBK.js", "../live-chunk-MHVHZHSV.js", "../packs/kongming-folio/folio-78b2a5e3ca120666.css", "../floor-72b05787ae4744b8.css"]).then(() => self.skipWaiting())));
});
function isStatic(url) {
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return false;
    const path = url.pathname.slice(root.pathname.length);
    return /^live-(?:web-|chunk-)?[A-Z0-9]+\.js$|^(?:folio|floor)-[a-f0-9]+\.css$/.test(path) || /^(?:src|packs|prompts|knowledge|web)\//.test(path) && /\.(?:html|js|css|json|png|webmanifest|woff2|webp|svg)$/.test(path);
}
self.addEventListener('message', event => {
    if (!event.source?.url?.startsWith(new URL('./', self.location).href) || !Array.isArray(event.data?.staticAssets)) return;
    const urls = event.data.staticAssets.slice(0, 1000).filter(value => typeof value === 'string' && URL.canParse(value))
        .map(value => new URL(value)).filter(url => isStatic(url) && !url.search);
    event.waitUntil(caches.open(CACHE).then(cache => Promise.allSettled(urls.map(url => cache.add(new Request(url, { redirect: 'error' }))))));
});
self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (event.request.method !== 'GET' || !isStatic(url) || event.request.headers.has('authorization')) return;
    event.respondWith(fetch(event.request, { cache: 'no-cache' }).then(response => {
        if (response.ok && response.type === 'basic' && !response.redirected) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then(cache => cache.put(event.request, copy)));
        }
        return response;
    }).catch(async () => (await (await caches.open(CACHE)).match(event.request)) ?? (event.request.mode === 'navigate' && await (await caches.open(CACHE)).match('./index.html')) ?? Response.error()));
});
