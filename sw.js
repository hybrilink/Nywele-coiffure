/* Nywele Pro — service worker : ouverture rapide, interface utilisable sans connexion,
   et notifications reçues même quand l'application est fermée. */
const PREFIXE = 'nywele-coiffeur';                       // chaque application garde ses propres copies
const VERSION = PREFIXE + '-2026-11-26a';
const FICHIERS = ['./', './index.html', './manifest.json', './logo-192.png', './logo-512.png', './logo-maskable-512.png',
  './apple-touch-icon.png', './favicon-48.png', './logo-nywele.jpg'];
const CACHES = { medias: [PREFIXE + '-medias-1', 500], carte: [PREFIXE + '-carte-1', 3000], libs: [PREFIXE + '-libs-1', 120] };

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(FICHIERS.map(f => c.add(f).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  const garder = new Set([VERSION, ...Object.values(CACHES).map(([n]) => n)]);
  // on ne supprime que les anciennes copies de CETTE application (l'autre appli Nywele peut être sur le même site)
  e.waitUntil(caches.keys().then(cles => Promise.all(cles.filter(k => k.startsWith(PREFIXE + '-') && !garder.has(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Économie de données : photos, morceaux de carte, polices et bibliothèques (React, MapLibre…) téléchargés une seule fois
function rangement(url) {
  if (/\/storage\/v1\/object\/public\//.test(url.pathname) && !/\.(mp4|webm|mov|3gp|m4v)$/i.test(url.pathname)) return CACHES.medias;
  if (/(^|\.)tile\.openstreetmap\.org$|arcgisonline\.com$|^tiles\.openfreemap\.org$/.test(url.hostname)) return CACHES.carte;
  if (/^(unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(url.hostname)) return CACHES.libs;
  return null;
}
async function ranger(nom, max) {
  const c = await caches.open(nom), cles = await c.keys();
  if (cles.length > max) await Promise.all(cles.slice(0, cles.length - max).map(k => c.delete(k)));
}
let rangements = 0;
async function depuisCache(r, [nom, max], fraicheur) {
  const c = await caches.open(nom), deja = await c.match(r.url);
  const reseau = () => fetch(r.url, { mode: 'cors', credentials: 'omit' }).then(rep => {
    if (rep.ok) { c.put(r.url, rep.clone()); if (++rangements % 50 === 0) ranger(nom, max); }
    return rep;
  });
  if (deja) { if (fraicheur) reseau().catch(() => null); return deja; }
  return reseau().catch(() => fetch(r));
}
self.addEventListener('fetch', e => {
  const r = e.request, url = new URL(r.url);
  if (r.method !== 'GET') return;
  if (url.origin !== location.origin) {
    const rg = rangement(url);
    if (rg && !r.headers.has('range')) e.respondWith(depuisCache(r, rg, /\.json$|\/styles\/|\/planet$/.test(url.pathname)));
    return;   // Supabase (données, temps réel) : toujours en direct, jamais en copie
  }
  if (r.mode === 'navigate' || url.pathname.endsWith('.html')) {
    // la page : réseau d'abord (toujours la dernière version), copie locale si pas de connexion
    e.respondWith(fetch(r).then(rep => { const copie = rep.clone(); caches.open(VERSION).then(c => c.put(r, copie)); return rep; })
      .catch(() => caches.match(r, { ignoreSearch: true }).then(x => x || caches.match('./index.html'))));
  } else if (/\.(png|jpg|json|js)$/.test(url.pathname) && !url.pathname.endsWith('/sw.js')) {
    e.respondWith(caches.match(r).then(x => x || fetch(r).then(rep => { const copie = rep.clone(); caches.open(VERSION).then(c => c.put(r, copie)); return rep; })));
  }
});

// Réponse à un appel directement depuis la notification (clé publique uniquement)
const BASE = 'https://lvqcrvmdudccypztejek.supabase.co', CLE_PUBLIQUE = 'sb_publishable_QIS4SKUPW23dOooiIMKPIg_s2FIemAS';
const SONNERIE = [900, 400, 900, 400, 900, 900, 900, 400, 900, 400, 900];

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { titre: 'Nywele', corps: e.data ? e.data.text() : '' }; }
  const x = d.donnees || {};
  if (x.type === 'appel') {
    if (x.expire && x.expire < Date.now()) return;
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l.forEach(c => c.postMessage({ type: 'appel', offre: x.offre })));
    e.waitUntil(montrerAppel(d, x).then(() => fermerAExpiration(d, x)));
    return;
  }
  e.waitUntil(self.registration.showNotification(d.titre || 'Nywele', {
    body: d.corps || '', tag: d.tag || 'nywele', renotify: true,
    icon: './logo-192.png', badge: './favicon-48.png', vibrate: [200, 100, 200],
    data: { url: self.registration.scope }
  }));
});
function montrerAppel(d, x) {
  const secondes = x.expire ? Math.max(1, Math.round((x.expire - Date.now()) / 1000)) : 30;
  return self.registration.showNotification('📞 ' + (d.titre || 'Nouvelle commande'), {
    body: (d.corps || '') + `\nRépondez dans ${secondes} s`, tag: d.tag || 'offre', renotify: true,
    icon: './logo-192.png', badge: './favicon-48.png', vibrate: SONNERIE, requireInteraction: true, silent: false,
    timestamp: Date.now(),
    actions: [{ action: 'accepter', title: '✅ Accepter' }, { action: 'refuser', title: '✖ Refuser' }],
    data: { url: self.registration.scope, appel: x }
  });
}
async function fermerAExpiration(d, x) {
  const reste = (x.expire || 0) - Date.now();
  if (reste <= 0 || reste > 120000) return;
  await new Promise(r => setTimeout(r, reste));
  (await self.registration.getNotifications({ tag: d.tag || 'offre' })).forEach(n => n.close());
}
function ouvrirAppli(suffixe = '') {
  const cible = self.registration.scope;
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(liste => {
    const ouverte = liste.find(c => c.url.startsWith(cible));
    if (ouverte) { ouverte.postMessage({ type: 'rafraichir' }); return ouverte.focus(); }
    return self.clients.openWindow(cible + suffixe);
  });
}
async function repondre(appel, accepte) {
  const r = await fetch(`${BASE}/rest/v1/rpc/repondre_offre_jeton`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: CLE_PUBLIQUE, Authorization: `Bearer ${CLE_PUBLIQUE}`, 'Content-Profile': 'nywele' },
    body: JSON.stringify({ p_offre: appel.offre, p_jeton: appel.jeton, p_accepte: accepte })
  });
  if (!r.ok) { let m = 'Cette commande n’est plus disponible.'; try { m = (await r.json()).message || m; } catch (_) {} throw new Error(m); }
}
self.addEventListener('notificationclick', e => {
  const n = e.notification, appel = n.data && n.data.appel;
  n.close();
  if (appel && (e.action === 'accepter' || e.action === 'refuser')) {
    const accepte = e.action === 'accepter';
    e.waitUntil(repondre(appel, accepte)
      .then(() => accepte ? ouvrirAppli()
        : self.registration.showNotification('Commande refusée', { body: 'Elle part au coiffeur suivant.', tag: 'refus', icon: './logo-192.png', silent: true }))
      .catch(err => self.registration.showNotification('Commande non disponible', { body: err.message, tag: 'refus', icon: './logo-192.png' })));
    return;
  }
  e.waitUntil(ouvrirAppli());
});
