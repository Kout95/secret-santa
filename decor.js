/*
 * Sous le sapin — décorations SVG dessinées en code et thème jour / nuit.
 * Chargé en `defer` avant les autres scripts : la guirlande et les symboles
 * sont en place avant qu'Alpine n'affiche la page.
 */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const THEME_KEY = "sous-le-sapin:theme";

  /* ---------------- Thème ---------------- */

  function savedTheme() {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch (e) {
      return null;
    }
  }
  /** Nuit de Noël par défaut, quel que soit le réglage du système. */
  function currentTheme() {
    return document.documentElement.dataset.theme === "light" ? "light" : "dark";
  }
  function applyTheme(theme, persist) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch (e) {
        /* stockage indisponible : le choix vaut pour cette visite */
      }
    }
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      const dark = theme === "dark";
      btn.setAttribute("aria-pressed", String(dark));
      btn.setAttribute("aria-label", dark ? "Passer en mode jour" : "Passer en mode nuit de Noël");
      btn.title = dark ? "Mode jour" : "Mode nuit de Noël";
    });
  }

  const initial = savedTheme();
  if (!document.documentElement.dataset.themeSource && (initial === "light" || initial === "dark")) {
    document.documentElement.dataset.theme = initial;
  }

  /**
   * Thème imposé par un lien de tirage (ambiance choisie par l'organisateur).
   * Le bouton reste utilisable, mais le choix ne vaut que pour cette visite.
   */
  window.SousLeSapinTheme = {
    fromLink(theme) {
      document.documentElement.dataset.themeSource = "lien";
      applyTheme(theme === "light" ? "light" : "dark", false);
    },
  };

  /* ---------------- Symboles SVG ---------------- */

  const r = (n) => Math.round(n * 10) / 10;

  /** Une tige droite garnie d'aiguilles inclinées vers la pointe. */
  function needles(x0, y0, x1, y1, maxLen, step) {
    const dx = x1 - x0, dy = y1 - y0;
    const L = Math.hypot(dx, dy);
    const ux = dx / L, uy = dy / L; // le long de la tige
    const nx = -uy, ny = ux; // perpendiculaire
    let d = `M${r(x0)} ${r(y0)}L${r(x1)} ${r(y1)}`;
    for (let s = step; s < L - 2; s += step) {
      const len = maxLen * (0.45 + 0.55 * (1 - s / L));
      const px = x0 + ux * s, py = y0 + uy * s;
      for (const side of [1, -1]) {
        const ex = px + ux * len * 0.62 + nx * len * 0.78 * side;
        const ey = py + uy * len * 0.62 + ny * len * 0.78 * side;
        d += `M${r(px)} ${r(py)}L${r(ex)} ${r(ey)}`;
      }
    }
    return d;
  }

  function branchSymbol() {
    const dark =
      needles(6, 70, 236, 46, 24, 6.5) +
      needles(70, 63, 132, 22, 15, 6) +
      needles(120, 58, 196, 88, 14, 6);
    const light =
      needles(14, 66, 230, 44, 16, 6.5) +
      needles(76, 60, 128, 28, 10, 6) +
      needles(126, 56, 190, 84, 9, 6);
    return `
      <symbol id="branche" viewBox="0 0 250 130">
        <path d="${dark}" stroke="var(--aiguille-sombre)" stroke-width="2.4" stroke-linecap="round" fill="none"/>
        <path d="${light}" stroke="var(--aiguille-claire)" stroke-width="1.6" stroke-linecap="round" fill="none"/>
        <path d="M150 52v22" stroke="var(--or)" stroke-width="1.2"/>
        <rect x="146.5" y="72" width="7" height="5" rx="1.2" fill="var(--or-sombre)"/>
        <circle cx="150" cy="87" r="11" fill="var(--or)"/>
        <path d="M144 82a7 7 0 0 1 6-4" stroke="#fff6dc" stroke-width="2" stroke-linecap="round" fill="none" opacity=".7"/>
        <g fill="var(--baie)">
          <circle cx="92" cy="72" r="4.6"/><circle cx="100" cy="76" r="4.2"/><circle cx="94" cy="81" r="4"/>
        </g>
      </symbol>`;
  }

  const SPRITE = `
    <svg xmlns="${NS}" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
      <defs>
        <g id="bras">
          <path d="M0 0V-11M0-7.5l-3.2-3.2M0-7.5l3.2-3.2M0-3.8l-2.4-2.4M0-3.8l2.4-2.4"/>
        </g>
      </defs>
      <symbol id="flocon" viewBox="-13 -13 26 26">
        <g stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none">
          <use href="#bras"/><use href="#bras" transform="rotate(60)"/><use href="#bras" transform="rotate(120)"/>
          <use href="#bras" transform="rotate(180)"/><use href="#bras" transform="rotate(240)"/><use href="#bras" transform="rotate(300)"/>
        </g>
      </symbol>
      ${branchSymbol()}
      <symbol id="cadeau" viewBox="0 0 64 64">
        <rect x="10" y="29" width="44" height="29" rx="3" fill="var(--paquet)"/>
        <rect x="6" y="20" width="52" height="11" rx="2.5" fill="var(--paquet-couvercle)"/>
        <rect x="29" y="20" width="6" height="38" fill="var(--or)"/>
        <path d="M32 20c-6-9-17-9-15-2 1 4 9 3 15 2zM32 20c6-9 17-9 15-2-1 4-9 3-15 2z" fill="var(--or)" stroke="var(--or-sombre)" stroke-width="1.2"/>
        <circle cx="32" cy="20" r="3" fill="var(--or-sombre)"/>
      </symbol>
      <symbol id="lune" viewBox="0 0 24 24">
        <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor"/>
      </symbol>
      <symbol id="soleil" viewBox="0 0 24 24">
        <g stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>
          <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>
        </g>
      </symbol>
    </svg>`;

  /* ---------------- Guirlande lumineuse ---------------- */

  function garland() {
    const W = 2400, span = 150, top = 6, sag = 30;
    const colors = ["or", "rouge", "or", "sapin", "or", "cuivre"]; // jamais rouge et vert côte à côte
    let wire = `M0 ${top}`;
    let bulbs = "";
    let b = 0;
    for (let x = 0; x < W; x += span) {
      const cx = x + span / 2, cy = top + sag * 2;
      wire += `Q${cx} ${cy} ${x + span} ${top}`;
      for (const t of [0.22, 0.5, 0.78]) {
        // Point et pente sur la courbe de Bézier quadratique.
        const px = (1 - t) * (1 - t) * x + 2 * (1 - t) * t * cx + t * t * (x + span);
        const py = (1 - t) * (1 - t) * top + 2 * (1 - t) * t * cy + t * t * top;
        const sx = 2 * (1 - t) * (cx - x) + 2 * t * (x + span - cx);
        const sy = 2 * (1 - t) * (cy - top) + 2 * t * (top - cy);
        const angle = (Math.atan2(sy, sx) * 180) / Math.PI;
        const c = colors[b % colors.length];
        bulbs +=
          `<g transform="translate(${r(px)} ${r(py)}) rotate(${r(angle * 0.5)})">` +
          `<rect x="-3" y="-1" width="6" height="6" rx="1.2" class="douille"/>` +
          `<ellipse cx="0" cy="13" rx="5.6" ry="8.4" class="ampoule ampoule-${c} t${b % 5}"/>` +
          `</g>`;
        b++;
      }
    }
    return (
      `<svg viewBox="0 0 ${W} 64" preserveAspectRatio="xMidYMin slice" aria-hidden="true" focusable="false">` +
      `<path d="${wire}" class="fil" fill="none"/>${bulbs}</svg>`
    );
  }

  /* ---------------- Mise en place ---------------- */

  function setup() {
    document.body.insertAdjacentHTML("afterbegin", SPRITE);
    document.querySelectorAll("[data-guirlande]").forEach((el) => (el.innerHTML = garland()));
    applyTheme(currentTheme(), false);
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const fromLink = document.documentElement.dataset.themeSource === "lien";
        applyTheme(currentTheme() === "dark" ? "light" : "dark", !fromLink);
      })
    );
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup);
  else setup();
})();
