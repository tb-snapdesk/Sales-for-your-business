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
 * Formulaire « bureaux disponibles » (optionnel) : ajouter widget=1 à l'adresse du script
 *   (ex. tag.js?consent=1&widget=1). Un petit encart propose au visiteur de laisser son e-mail
 *   pour recevoir les espaces disponibles ; sa fiche est alors créée dans le Radar et ses visites
 *   passées lui sont rattachées. Réglages : widget_delay=secondes (défaut 20, 8 sur les pages clés).
 *
 * Liens suivis : une adresse du site avec ?rdr=… (bouton « Lien suivi » d'un contact du Radar)
 *   permet de reconnaître la personne qui l'ouvre.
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
  if (consentScript) decide(true);
  // Si personne ne répond (pas de bandeau, bandeau ignoré, script "consent" absent),
  // on envoie sans cookie après 2 s.
  if (!decided) setTimeout(function () { if (!decided) decide(false); }, 2000);

  // Sites "single page" : suivre les changements d'URL
  var push = history.pushState;
  history.pushState = function () { push.apply(this, arguments); setTimeout(pageview, 0); };
  w.addEventListener("popstate", pageview);

  pageview();

  // ---------- Formulaire « bureaux disponibles » ----------
  if (param("widget") === "1") {
    var DONE = "_radar_w_done";
    var HIDDEN = "_radar_w_hidden";
    var store = function (k, area) { try { return w[area].getItem(k); } catch (e) { return null; } };
    var keep = function (k, area) { try { w[area].setItem(k, "1"); } catch (e) { /* navigation privée */ } };
    var keyPage = /espace|bureau|tarif|prix|contact|disponib/i.test(location.pathname);
    var delay = (parseInt(param("widget_delay") || "", 10) || (keyPage ? 8 : 20)) * 1000;
    if (!store(DONE, "localStorage") && !store(HIDDEN, "sessionStorage")) setTimeout(showWidget, delay);
  }

  function showWidget() {
    if (d.getElementById("radar-w")) return;
    var css =
      "#radar-w{position:fixed;right:20px;bottom:20px;z-index:2147483000;width:330px;max-width:calc(100vw - 40px);" +
      "background:#fff;color:#1d1d1f;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.18);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;" +
      "padding:18px 18px 16px;animation:radarIn .35s ease-out}" +
      "@keyframes radarIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}" +
      "#radar-w h3{margin:0 26px 4px 0;font-size:16px;line-height:1.3}" +
      "#radar-w p{margin:0 0 12px;color:#555}" +
      "#radar-w input[type=email],#radar-w input[type=text],#radar-w input[type=tel]{display:block;width:100%;box-sizing:border-box;margin:0 0 8px;" +
      "padding:9px 11px;border:1px solid #d0d0d6;border-radius:8px;font:inherit;color:inherit;background:#fff}" +
      "#radar-w label.c{display:flex;gap:8px;align-items:flex-start;font-size:12px;color:#555;margin:4px 0 12px}" +
      "#radar-w button.s{width:100%;padding:10px;border:0;border-radius:8px;background:#1d1d1f;color:#fff;font:inherit;font-weight:600;cursor:pointer}" +
      "#radar-w button.s:disabled{opacity:.6;cursor:default}" +
      "#radar-w .x{position:absolute;top:10px;right:10px;border:0;background:none;font-size:20px;line-height:1;color:#888;cursor:pointer;padding:4px}" +
      "#radar-w .e{color:#b42318;font-size:12px;margin:0 0 8px}" +
      "#radar-w .hp{position:absolute;left:-5000px}";
    var style = d.createElement("style");
    style.textContent = css;
    d.head.appendChild(style);

    var box = d.createElement("div");
    box.id = "radar-w";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Recevoir les bureaux disponibles");
    box.innerHTML =
      '<button class="x" type="button" aria-label="Fermer">×</button>' +
      "<h3>Recevez les bureaux disponibles</h3>" +
      "<p>Dites-nous ce que vous cherchez : on vous envoie les espaces libres qui correspondent.</p>" +
      "<form novalidate>" +
      '<input type="email" name="email" placeholder="E-mail professionnel" required autocomplete="email">' +
      '<input type="text" name="name" placeholder="Prénom et nom" autocomplete="name">' +
      '<input type="tel" name="phone" placeholder="Téléphone (facultatif)" autocomplete="tel">' +
      '<input type="text" name="need" placeholder="Nombre de postes, quartier…">' +
      '<input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<label class="c"><input type="checkbox" name="consent"> J\'accepte que Snapdesk me recontacte au sujet de ma recherche de bureaux.</label>' +
      '<div class="e" hidden></div>' +
      '<button class="s" type="submit">Recevoir les disponibilités</button>' +
      "</form>";
    d.body.appendChild(box);

    box.querySelector(".x").addEventListener("click", function () {
      keep("_radar_w_hidden", "sessionStorage");
      box.parentNode.removeChild(box);
    });
    var form = box.querySelector("form");
    var err = box.querySelector(".e");
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var f = form.elements;
      var email = (f.email.value || "").trim();
      var fail = !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) ? "Merci d'indiquer un e-mail valide."
        : !f.consent.checked ? "Merci de cocher la case pour que l'on puisse vous recontacter." : "";
      if (fail) { err.textContent = fail; err.hidden = false; return; }
      err.hidden = true;
      var btn = form.querySelector("button.s");
      btn.disabled = true;
      btn.textContent = "Envoi…";
      var i = ids();
      fetch(base + "/api/identify", {
        method: "POST", mode: "cors", headers: { "content-type": "text/plain" },
        body: JSON.stringify({
          email: email, name: f.name.value, phone: f.phone.value, need: f.need.value, website: f.website.value,
          consent: true, u: location.href, vid: i.vid || null, hutk: i.hutk || null,
        }),
      }).then(function (res) {
        if (!res.ok) throw new Error();
        keep("_radar_w_done", "localStorage");
        box.innerHTML = '<button class="x" type="button" aria-label="Fermer">×</button><h3>Merci !</h3>' +
          "<p>Un conseiller Snapdesk vous envoie les espaces disponibles très vite.</p>";
        box.querySelector(".x").addEventListener("click", function () { box.parentNode.removeChild(box); });
      }).catch(function () {
        btn.disabled = false;
        btn.textContent = "Recevoir les disponibilités";
        err.textContent = "L'envoi n'a pas fonctionné, merci de réessayer.";
        err.hidden = false;
      });
    });
  }
})(window, document);
