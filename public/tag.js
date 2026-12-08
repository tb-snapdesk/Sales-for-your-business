/*!
 * Radar prospects – tag de suivi des visites
 *
 * À coller dans le <head> de chaque page du site :
 *   <script async src="https://VOTRE-PROJET.vercel.app/tag.js"></script>
 *
 * Options (attributs du <script>) :
 *   data-endpoint="https://…/api/collect"  URL de collecte (par défaut : même domaine que tag.js)
 *   data-consent="hubspot" | "manual" | "none"
 *       hubspot (défaut) : lit le consentement du bandeau cookies HubSpot
 *       manual           : attend un appel à window.radar('consent', true)
 *       none             : ne dépose jamais d'identifiant (mode sans cookie uniquement)
 *
 * Respect de la vie privée :
 *   - Sans consentement : une simple requête par page, sans cookie ni stockage local.
 *     Le serveur en déduit l'entreprise (via l'IP, qui n'est pas conservée).
 *   - Avec consentement "analytics" : identifiant visiteur (cookie 13 mois max,
 *     recommandation CNIL), identifiant de session, et cookie hubspotutk pour faire
 *     le lien avec un contact HubSpot connu.
 */
(function (w, d) {
  "use strict";
  if (w.__radarLoaded) return;
  w.__radarLoaded = true;

  var script = d.currentScript;
  var base = script && script.src ? script.src.replace(/\/tag\.js.*$/, "") : "";
  var endpoint = (script && script.getAttribute("data-endpoint")) || base + "/api/collect";
  var consentMode = (script && script.getAttribute("data-consent")) || "hubspot";
  var debugIp = script && script.getAttribute("data-debug-ip"); // test local uniquement

  var consent = false;
  var decided = consentMode === "none";
  var queue = [];
  var VID = "_radar_vid";
  var SID = "_radar_sid";

  function cookie(name) {
    var m = d.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }
  function setCookie(name, value, days) {
    var exp = days ? "; max-age=" + days * 86400 : "";
    d.cookie = name + "=" + encodeURIComponent(value) + exp + "; path=/; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
  }
  function uid() {
    return (w.crypto && w.crypto.randomUUID) ? w.crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
  function ids() {
    if (!consent) return {};
    var vid = cookie(VID) || uid();
    setCookie(VID, vid, 395); // ~13 mois
    var sid = cookie(SID) || uid();
    setCookie(SID, sid, 1800 / 86400); // la session expire après 30 min d'inactivité
    return { vid: vid, sid: sid, hutk: cookie("hubspotutk") };
  }

  function send() {
    var i = ids();
    var payload = {
      u: location.href,
      t: d.title,
      r: d.referrer,
      vid: i.vid || null,
      sid: i.sid || null,
      hutk: i.hutk || null,
    };
    if (debugIp) payload.debugIp = debugIp;
    var body = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(endpoint, new Blob([body], { type: "text/plain" }))) return;
    } catch (e) { /* on tente fetch */ }
    try {
      fetch(endpoint, { method: "POST", body: body, keepalive: true, mode: "cors", headers: { "content-type": "text/plain" } });
    } catch (e) { /* silencieux */ }
  }

  var lastUrl = null;
  function pageview() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    if (decided) send();
    else queue.push(1);
  }
  function decide(granted) {
    consent = !!granted && consentMode !== "none";
    if (!consent) {
      // Consentement retiré : on supprime nos cookies
      setCookie(VID, "", -1);
      setCookie(SID, "", -1);
    }
    if (!decided) {
      decided = true;
      while (queue.length) { queue.pop(); send(); }
    }
  }

  // API publique : window.radar('consent', true|false) ou window.radar('pageview')
  w.radar = function (cmd, arg) {
    if (cmd === "consent") decide(arg);
    if (cmd === "pageview") { lastUrl = null; pageview(); }
  };

  if (consentMode === "hubspot") {
    var _hsq = (w._hsq = w._hsq || []);
    _hsq.push(["addPrivacyConsentListener", function (c) {
      decide(c && (c.allowed || (c.categories && c.categories.analytics)));
    }]);
  }
  // Si personne ne répond (pas de bandeau, bandeau ignoré), on envoie sans cookie après 2 s.
  if (!decided) setTimeout(function () { if (!decided) decide(false); }, 2000);

  // Sites "single page" : suivre les changements d'URL
  var push = history.pushState;
  history.pushState = function () { push.apply(this, arguments); setTimeout(pageview, 0); };
  w.addEventListener("popstate", pageview);

  pageview();
})(window, document);
