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
      var h = location.hash.slice(1).replace(/-/g, "+").replace(/_/g, "/");
      if (h && h.length <= 4096) {
        var bin = atob(h + "===".slice((h.length + 3) % 4));
        var bytes = Uint8Array.from(bin, function (c) { return c.charCodeAt(0); });
        var t = JSON.parse(new TextDecoder().decode(bytes)).t;
        if (t === "jour" || t === "nuit") {
          root.dataset.theme = t === "jour" ? "light" : "dark";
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
