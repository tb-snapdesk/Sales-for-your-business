/*!
 * Radar prospects – tag de suivi des visites
 *
 * DEUX FAÇONS DE L'INSTALLER (la page /installation du Radar donne les codes prêts à copier)
 *
 * A. Un seul script, si le site utilise le bandeau cookies HubSpot :
 *      <script async src="https://RADAR/tag.js"></script>
 *    Le tag lit lui-même le choix du visiteur dans le bandeau HubSpot.
 *
 * B. Deux scripts, comme GetQuanty (idéal avec Google Tag Manager ou un autre bandeau) :
 *      1. Sur toutes les pages, AVANT acceptation des cookies :
 *         <script async src="https://RADAR/tag.js?notrack=1"></script>
 *      2. Sur toutes les pages, APRÈS acceptation des cookies :
 *         <script async src="https://RADAR/tag.js?consent=1"></script>
 *    Si les deux se chargent sur la même page, la visite n'est comptée qu'une fois.
 *
 * Options avancées (attributs du <script>) :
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
  var script = d.currentScript;
  var src = (script && script.src) || "";
  var query = src.indexOf("?") > -1 ? src.split("?")[1] : "";
  function param(name) {
    var m = query.match(new RegExp("(?:^|&)" + name + "=([^&]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }
  var consentScript = param("consent") === "1"; // script B2 : chargé après acceptation des cookies
  var notrackScript = param("notrack") === "1"; // script B1 : chargé avant acceptation

  // Déjà chargé sur la page (ex. les deux scripts B) : le 2e ne fait que transmettre le consentement.
  if (w.__radarLoaded) {
    if (consentScript && w.radar) w.radar("consent", true);
    return;
  }
  w.__radarLoaded = true;

  var base = src.replace(/\/tag\.js.*$/, "");
  var endpoint = (script && script.getAttribute("data-endpoint")) || base + "/api/collect";
  var consentMode = (script && script.getAttribute("data-consent")) ||
    (consentScript || notrackScript ? "manual" : "hubspot");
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
    // Identifiant Google Analytics (cookie _ga « GA1.1.123.456 » → « 123.456 ») : sert à retrouver
    // la même visite dans Leadfeeder, qui le relève aussi.
    var ga = (cookie("_ga") || "").split(".").slice(-2).join(".");
    return { vid: vid, sid: sid, hutk: cookie("hubspotutk"), ga: /^\d+\.\d+$/.test(ga) ? ga : null };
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
      ga: i.ga || null,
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

  // Le visiteur se déclare : e-mail saisi dans un formulaire du site, ou lien d'un e-mail (?rk=identifiant du contact).
  var told = {};
  function identify(field, value) {
    value = String(value || "").trim();
    if (!value || told[field + value]) return;
    told[field + value] = 1;
    var payload = { u: location.href, vid: ids().vid || null };
    payload[field] = value;
    if (debugIp) payload.debugIp = debugIp;
    var body = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(endpoint, new Blob([body], { type: "text/plain" }))) return;
    } catch (e) { /* on tente fetch */ }
    try {
      fetch(endpoint, { method: "POST", body: body, keepalive: true, mode: "cors", headers: { "content-type": "text/plain" } });
    } catch (e) { /* silencieux */ }
  }
  var MAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
  // Formulaires de la page
  d.addEventListener("submit", function (e) {
    try {
      var f = e.target;
      if (!f || !f.querySelectorAll) return;
      var inputs = f.querySelectorAll("input[type=email], input[name*=mail i]");
      for (var k = 0; k < inputs.length; k++) if (MAIL.test(inputs[k].value)) { identify("em", inputs[k].value); break; }
    } catch (err) { /* silencieux */ }
  }, true);
  // Formulaires HubSpot (intégrés ou en iframe) : HubSpot prévient la page à l'envoi
  w.addEventListener("message", function (e) {
    try {
      var m = e.data;
      if (!m || m.type !== "hsFormCallback" || !/^onFormSubmit(ted)?$/.test(m.eventName)) return;
      var data = m.data && (m.data.submissionValues || m.data);
      var email = null;
      if (data && data.email) email = data.email;
      else if (data && data.length) for (var k = 0; k < data.length; k++) if (data[k] && data[k].name === "email") email = data[k].value;
      if (MAIL.test(email || "")) identify("em", email);
    } catch (err) { /* silencieux */ }
  });
  // Lien d'un e-mail : ?rk=<identifiant du contact HubSpot>, retiré de la barre d'adresse aussitôt lu
  function linkId() {
    var m = location.search.match(/[?&]rk=(\d{1,20})(?:&|$)/);
    if (!m) return;
    try {
      var clean = location.href.replace(/([?&])rk=\d+(&|$)/, function (_, a, b) { return b ? a : ""; });
      history.replaceState(history.state, "", clean);
    } catch (err) { /* silencieux */ }
    identify("rk", m[1]);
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
      linkId();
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
  if (consentScript) decide(true);
  // Si personne ne répond (pas de bandeau, bandeau ignoré, script "consent" absent),
  // on envoie sans cookie après 2 s.
  if (!decided) setTimeout(function () { if (!decided) decide(false); }, 2000);

  // Sites "single page" : suivre les changements d'URL
  var push = history.pushState;
  history.pushState = function () { push.apply(this, arguments); setTimeout(pageview, 0); };
  w.addEventListener("popstate", pageview);

  pageview();
  if (decided) linkId();
})(window, document);
