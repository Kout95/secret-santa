"use strict";
/*
 * Cohérence du site publié : tout fichier référencé par les pages est bien copié
 * par `make site`, et les deux pages portent les mêmes protections.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PAGES = ["index.html", "tirage.html"];
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function siteFiles() {
  const m = read("Makefile").match(/^SITE_FILES\s*:=\s*(.+)$/m);
  assert.ok(m, "SITE_FILES introuvable dans le Makefile");
  return m[1].trim().split(/\s+/);
}

test("make site publie tous les fichiers référencés par les pages", () => {
  const published = siteFiles();
  const covered = (ref) => published.some((p) => ref === p || ref.startsWith(p + "/"));
  for (const page of PAGES) {
    assert.ok(published.includes(page), `${page} n'est pas publiée`);
    const refs = [...read(page).matchAll(/(?:src|href)="([^"#]+)"/g)]
      .map((m) => m[1])
      .filter((r) => !/^(https?:|data:|mailto:|\.\/$)/.test(r));
    for (const ref of refs) {
      assert.ok(fs.existsSync(path.join(ROOT, ref)), `${page} référence ${ref}, introuvable`);
      assert.ok(covered(ref), `${page} référence ${ref}, absent de SITE_FILES`);
    }
  }
  for (const f of published) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} (SITE_FILES) introuvable`);
  for (const f of published) assert.ok(!/^(test|scripts|\.)/.test(f), `${f} ne doit pas être publié`);
});

test("chaque page a une image d'aperçu publiée, au format 1200 × 630", () => {
  const SITE_URL = "https://kout95.github.io/secret-santa/";
  const published = siteFiles();
  for (const page of PAGES) {
    const html = read(page);
    const m = html.match(/<meta property="og:image" content="([^"]+)">/);
    assert.ok(m, `${page} : pas d'og:image`);
    assert.ok(m[1].startsWith(SITE_URL), `${page} : og:image doit être une URL absolue du site`);
    const file = m[1].slice(SITE_URL.length);
    assert.ok(published.some((p) => file === p || file.startsWith(p + "/")), `${file} absent de SITE_FILES`);
    const png = fs.readFileSync(path.join(ROOT, file));
    assert.equal(png.toString("latin1", 1, 4), "PNG", `${file} n'est pas un PNG`);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], `${file} : dimensions`);
    assert.match(html, /<meta property="og:image:alt" content="[^"]+">/, `${page} : pas de texte alternatif`);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/, `${page} : pas de twitter:card`);
  }
});

test("les polices sont servies par le site, sans requête vers un tiers", () => {
  const published = siteFiles();
  const covered = (ref) => published.some((p) => ref === p || ref.startsWith(p + "/"));
  const css = read("styles.css");
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]).filter((u) => !u.startsWith("data:"));
  assert.ok(urls.some((u) => u.endsWith(".woff2")), "aucune police déclarée dans styles.css");
  for (const u of urls) {
    assert.doesNotMatch(u, /^(https?:)?\/\//, `styles.css charge ${u} depuis un autre site`);
    assert.ok(fs.existsSync(path.join(ROOT, u)), `styles.css référence ${u}, introuvable`);
    assert.ok(covered(u), `styles.css référence ${u}, absent de SITE_FILES`);
  }
  for (const page of PAGES) {
    assert.doesNotMatch(read(page), /(?:src|href)="(?:https?:)?\/\//, `${page} charge une ressource depuis un autre site`);
  }
});

test("les deux pages ont la même CSP stricte, sans script ni style en ligne", () => {
  const csps = PAGES.map((page) => {
    const html = read(page);
    const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
    assert.ok(m, `${page} : pas de CSP`);
    assert.match(html, /<meta name="referrer" content="no-referrer">/, `${page} : pas de politique de référent`);
    // Aucun script en ligne : tout <script> a un src.
    for (const tag of html.match(/<script\b[^>]*>/g) || []) assert.match(tag, /\bsrc=/, `${page} : script en ligne ${tag}`);
    assert.doesNotMatch(html, /\sstyle="/, `${page} : attribut style en ligne`);
    assert.doesNotMatch(html, /\sx-html=/, `${page} : x-html injecte du HTML`);
    assert.doesNotMatch(html, /\son[a-z]+="/, `${page} : gestionnaire d'événement en ligne`);
    return m[1];
  });
  assert.equal(csps[0], csps[1], "CSP différente entre les pages");
  const csp = Object.fromEntries(csps[0].split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(csp["default-src"], ["'none'"]);
  assert.deepEqual(csp["connect-src"], ["'none'"], "aucune requête réseau depuis le code");
  assert.deepEqual(csp["object-src"], ["'none'"]);
  assert.deepEqual(csp["base-uri"], ["'none'"]);
  assert.ok(!csp["script-src"].includes("'unsafe-inline'"), "script-src ne doit pas autoriser le code en ligne");
  assert.ok(csp["script-src"].every((s) => ["'self'", "'unsafe-eval'"].includes(s)), "script-src : origine du site seulement");
  assert.deepEqual(csp["style-src"], ["'self'"], "style-src : origine du site seulement");
  assert.deepEqual(csp["font-src"], ["'self'"], "font-src : origine du site seulement");
  assert.deepEqual(csp["media-src"], ["'self'"], "media-src : origine du site seulement");
});

test("aucune donnée de saisie n'est insérée comme HTML par le code", () => {
  for (const f of ["app.js", "decor.js", "draw.js", "theme-init.js"]) {
    const src = read(f);
    // decor.js insère uniquement le SVG qu'il construit lui-même.
    const sinks = src.match(/\.(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write|\beval\(|new Function/g) || [];
    if (f === "decor.js") assert.ok(sinks.length <= 2, `${f} : ${sinks.join(", ")}`);
    else assert.deepEqual(sinks, [], `${f} : ${sinks.join(", ")}`);
  }
});
