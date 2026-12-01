/*
 * Sous le sapin — thème appliqué avant le premier affichage, pour éviter un flash.
 * Chargé de façon synchrone dans le <head> (pas de script en ligne : la CSP l'interdit).
 * Avec l'attribut data-lien (page tirage.html), l'ambiance portée par le lien l'emporte.
 * Sinon : le choix du visiteur, et à défaut la nuit de Noël (thème par défaut du CSS).
 */
(function () {
  "use strict";
  var root = document.documentElement;
  var script = document.currentScript;
  if (script && script.hasAttribute("data-lien")) {
    try {
      // Lien ?c=<code> : octet 0 = version (1), octet 1 = ambiance (1 = nuit, 2 = jour), voir draw.js.
      var c = (new URLSearchParams(location.search).get("c") || "").replace(/-/g, "+").replace(/_/g, "/");
      if (c && c.length <= 4096) {
        var bin = atob(c.slice(0, 4));
        if (bin.charCodeAt(0) === 1 && (bin.charCodeAt(1) === 1 || bin.charCodeAt(1) === 2)) {
          root.dataset.theme = bin.charCodeAt(1) === 2 ? "light" : "dark";
          root.dataset.themeSource = "lien";
          return;
        }
      }
    } catch (e) {
      /* lien abîmé : la page affichera son message */
    }
  }
  try {
    var saved = localStorage.getItem("sous-le-sapin:theme");
    if (saved === "light" || saved === "dark") root.dataset.theme = saved;
  } catch (e) {
    /* stockage indisponible */
  }
})();
