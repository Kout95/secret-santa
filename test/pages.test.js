"use strict";
/*
 * Vérification des deux pages dans un Chrome headless, sans dépendance :
 * un petit serveur statique et le protocole DevTools via le WebSocket de Node (≥ 22).
 * Ignoré si Chrome est introuvable (variable CHROME_PATH pour l'indiquer).
 * SCREENSHOT_DIR=… enregistre des captures d'écran pour un contrôle visuel.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const D = require("../draw.js");
const { createServer } = require("../scripts/serve.js");

const CANDIDATES = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const CHROME = CANDIDATES.find((p) => fs.existsSync(p));
const SKIP = !CHROME ? "Chrome introuvable" : typeof WebSocket === "undefined" ? "Node ≥ 22 requis" : false;
const SHOTS = process.env.SCREENSHOT_DIR;
// Mot de l'organisateur piégé : deux lignes et du « HTML » qui doit rester du texte.
const MOT = "Budget 20 €, échange le 24 au soir.\n<img src=x onerror=window.__xss=1> chez Mamie";

/* ---------------- Serveur statique (le même que `make dev`) ---------------- */

function startServer() {
  const server = createServer();
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/* ---------------- Client DevTools minimal ---------------- */

async function launchChrome() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "sous-le-sapin-chrome-"));
  const proc = spawn(CHROME, [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--hide-scrollbars",
    "--window-size=1280,900",
    // Les runners Ubuntu récents bloquent le bac à sable de Chrome (AppArmor).
    ...(process.env.CI ? ["--no-sandbox"] : []),
    "about:blank",
  ]);
  // Chrome écrit encore dans son profil (cache des images) en se fermant :
  // on attend sa sortie avant de supprimer le dossier.
  const kill = async () => {
    if (proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise((resolve) => proc.once("exit", resolve));
      proc.kill();
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  let ws;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = "";
      const timer = setTimeout(() => reject(new Error("Chrome ne répond pas")), 20000);
      proc.stderr.on("data", (d) => {
        buf += d;
        const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      proc.on("exit", () => {
        clearTimeout(timer);
        reject(new Error("Chrome s'est arrêté : " + buf));
      });
    });
    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error("Connexion à Chrome impossible"));
    });
  } catch (e) {
    await kill();
    throw e;
  }
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) {
      listeners.forEach((fn) => fn(msg));
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
    });
  const close = () => {
    try { ws.close(); } catch (e) { /* déjà fermé */ }
    return kill();
  };
  return { send, listeners, close };
}

async function openPage(browser, { width = 1280, height = 900, mobile = false, reducedMotion = false, dark = false } = {}) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p) => browser.send(m, p, sessionId);
  const errors = [];
  browser.listeners.push((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    if (
      msg.method === "Log.entryAdded" &&
      msg.params.entry.level === "error" &&
      // L'avertissement avant de quitter la page sans sauvegarde : voulu. Chrome
      // signale qu'il ne l'affiche pas aux navigations sans geste de l'utilisateur.
      !/beforeunload' confirmation panel/.test(msg.params.entry.text)
    ) {
      errors.push(msg.params.entry.text);
    }
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  // Toute violation de la CSP devient une erreur de test (le relais survit aux navigations).
  await send("Runtime.addBinding", { name: "__cspViolation" });
  browser.listeners.push((msg) => {
    if (msg.sessionId === sessionId && msg.method === "Runtime.bindingCalled" && msg.params.name === "__cspViolation") {
      errors.push("CSP : " + msg.params.payload);
    }
  });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source:
      "document.addEventListener('securitypolicyviolation', (e) => " +
      "window.__cspViolation(e.violatedDirective + ' ' + (e.blockedURI || 'inline') + ' ' + (e.sourceFile || '') + ':' + e.lineNumber));",
  });
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" },
      { name: "prefers-color-scheme", value: dark ? "dark" : "light" },
    ],
  });

  const evaluate = async (fn, ...args) => {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error("Erreur dans la page : " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const waitFor = async (fn, what, timeout = 8000, ...args) => {
    const end = Date.now() + timeout;
    for (;;) {
      const v = await evaluate(fn, ...args);
      if (v) return v;
      if (Date.now() > end) throw new Error("Délai dépassé : " + what);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const goto = async (url) => {
    await send("Page.navigate", { url });
    await waitFor(
      () => document.readyState === "complete" && !!window.Alpine && !!document.querySelector("[x-data]")?._x_dataStack,
      "chargement de " + url
    );
    await new Promise((r) => setTimeout(r, 150));
  };
  const screenshot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    fs.writeFileSync(path.join(SHOTS, name + ".png"), Buffer.from(data, "base64"));
  };
  const close = () => browser.send("Target.closeTarget", { targetId });
  return { send, evaluate, waitFor, goto, screenshot, errors, close };
}

/* ---------------- Actions dans la page ---------------- */

const fill = (selector, value) => {
  const el = document.querySelector(selector);
  el.value = value;
  el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  return true;
};
const click = (selector) => {
  const el = document.querySelector(selector);
  if (!el) throw new Error("introuvable : " + selector);
  el.click();
  return true;
};
const clickText = (text) => {
  const el = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text && !b.disabled);
  if (!el) throw new Error("bouton introuvable : " + text);
  el.click();
  return true;
};

/** Contrôle de contraste WCAG sur les textes visibles. Retourne les échecs. */
const contrastFailures = () => {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0.9) return c;
    }
    return parse(getComputedStyle(document.body).backgroundColor);
  };
  const failures = [];
  const nodes = document.querySelectorAll("h1, h2, h3, p, label, button, a, li, span, strong, small, output");
  for (const el of nodes) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (cs.visibility === "hidden" || rect.width === 0 || el.closest("[aria-hidden=true], .visuellement-cache")) continue;
    if (el.disabled || el.closest("button:disabled")) continue;
    const fg = parse(cs.color);
    const bg = bgOf(el);
    const L1 = lum(fg), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) failures.push(`${el.tagName}.${el.className} « ${el.textContent.trim().slice(0, 30)} » : ${ratio.toFixed(2)}`);
  }
  return failures;
};

// En émulation mobile, la zone d'affichage s'élargit pour suivre un contenu qui déborde :
// on compare donc à la largeur réelle de l'écran.
const noHorizontalScroll = () =>
  window.innerWidth <= screen.width && document.documentElement.scrollWidth <= screen.width;

/* ---------------- Tests ---------------- */

test("pages dans un navigateur headless", { skip: SKIP, timeout: 120000 }, async (t) => {
  const server = await startServer();
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await launchChrome();
  t.after(() => browser.close());

  let links = [];

  await t.test("organisateur : saisie, contrôles et tirage", async () => {
    const page = await openPage(browser);
    await page.goto(base + "index.html");
    await page.evaluate(() => localStorage.clear());
    await page.goto(base + "index.html");

    const button = () => document.querySelector("button[type=submit]").disabled;
    const status = () => document.querySelector(".etat").textContent.trim();

    assert.equal(await page.evaluate(button), true, "bouton désactivé au départ");
    assert.match(await page.evaluate(status), /Donnez un nom à l'événement/);

    await page.evaluate(fill, "#evt", "Noël famille Chouette");
    await page.evaluate(fill, "#msg", MOT);
    assert.equal(await page.evaluate(() => document.querySelector("#msg-compteur").textContent), `${MOT.length} / 400`);
    for (const name of ["Marie", "Paul", "Léa", "Hugo", "Éloïse"]) {
      await page.evaluate(fill, "#nouveau", name);
      await page.evaluate(clickText, "Ajouter");
    }
    // Doublon refusé, même avec une autre casse.
    await page.evaluate(fill, "#nouveau", "  marie ");
    await page.evaluate(clickText, "Ajouter");
    assert.match(await page.evaluate(() => document.querySelector("#nom-erreur").textContent), /« Marie » est déjà dans la liste/);
    assert.equal(await page.evaluate(() => document.querySelectorAll(".pastille").length), 5);

    // k trop grand pour Marie une fois l'exclusion posée.
    await page.evaluate(clickText, "+");
    await page.evaluate(clickText, "+");
    await page.evaluate(clickText, "+");
    await page.evaluate(fill, "#ex-de", "Marie");
    await page.evaluate(fill, "#ex-a", "Paul");
    await page.evaluate(clickText, "Ajouter l'exclusion");
    await page.waitFor(() => document.querySelector(".liste-exclusions li"), "exclusion affichée");
    assert.equal(await page.evaluate(button), true);
    assert.equal(await page.evaluate(status), "Avec 4 tirages, Marie n'a que 3 destinataires possibles.");

    await page.evaluate(clickText, "−");
    await page.evaluate(clickText, "−");
    assert.equal(await page.evaluate(() => document.querySelector(".stepper output").textContent), "2");
    // Sans réciprocité, Marie (exclue avec Paul) n'a que 3 personnes pour 2 + 2 liens.
    await page.evaluate(click, ".interrupteur input");
    await page.waitFor(() => document.querySelector(".etat").textContent.includes("Sans réciprocité"), "message non-réciprocité");
    assert.equal(await page.evaluate(button), true);
    assert.equal(
      await page.evaluate(status),
      "Sans réciprocité, Marie doit être relié·e à 4 personnes différentes mais n'en a que 3 possibles."
    );
    await page.evaluate(fill, "#nouveau", "Tom");
    await page.evaluate(clickText, "Ajouter");
    await page.waitFor(() => !document.querySelector("button[type=submit]").disabled, "bouton activé");
    assert.match(await page.evaluate(status), /Tout est prêt : 6 participants, 2 tirages chacun/);
    await page.screenshot("index-saisie");

    // La saisie est gardée, sans résultat.
    const cfg = {
      participants: ["Marie", "Paul", "Léa", "Hugo", "Éloïse", "Tom"],
      k: 2,
      exclusions: [{ de: "Marie", a: "Paul", both: true }],
      noReciprocity: true,
    };
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("sous-le-sapin:saisie:v1")));
    assert.deepEqual(saved, { evt: "Noël famille Chouette", msg: MOT, ...cfg, ambiance: "nuit" });

    // Tirage.
    await page.evaluate(click, "button[type=submit]");
    await page.waitFor(() => document.querySelectorAll(".lien").length === 6, "liens affichés");
    const shown = await page.evaluate(() => document.querySelector("#resultats").innerText);
    assert.doesNotMatch(shown, /→|offre à|gâte/i, "aucun résultat montré à l'organisateur");
    links = await page.evaluate(() => Alpine.$data(document.querySelector("[x-data]")).links.map((l) => ({ name: l.name, url: l.url })));
    const assignment = {};
    for (const l of links) {
      const u = new URL(l.url);
      assert.equal(u.pathname, "/tirage.html");
      const data = D.decodeResult(u.hash);
      assert.equal(data.evt, "Noël famille Chouette");
      assert.equal(data.de, l.name);
      assert.equal(data.t, "nuit", "ambiance nuit par défaut");
      assert.equal(data.m, MOT, "mot de l'organisateur dans le lien");
      assignment[data.de] = data.a;
    }
    assert.deepEqual(D.validateAssignment(cfg, assignment), []);
    const storage = await page.evaluate(() => JSON.stringify(localStorage));
    assert.doesNotMatch(storage, /tirage\.html|"a":/, "aucun résultat dans localStorage");

    // Copier et partager.
    await page.evaluate(() => {
      window.__copie = [];
      window.__partage = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => window.__copie.push(t) }, configurable: true });
      navigator.share = async (d) => window.__partage.push(d);
    });
    await page.evaluate(() => document.querySelector(".lien .bouton-secondaire").click());
    await page.waitFor(() => window.__copie.length === 1, "copie");
    assert.equal(await page.evaluate(() => window.__copie[0]), links[0].url);
    await page.evaluate(() => document.querySelector(".lien .bouton-primaire").click());
    await page.waitFor(() => window.__partage.length === 1, "partage");
    const shared = await page.evaluate(() => window.__partage[0]);
    assert.equal(shared.text, "Ton tirage pour Noël famille Chouette 🎁");
    assert.equal(shared.url, links[0].url);
    await page.screenshot("index-liens");

    // Une modification rend les liens obsolètes.
    await page.evaluate(fill, "#evt", "Noël famille Chouette 2");
    await page.waitFor(() => document.querySelector("#resultats h2").textContent.includes("La saisie a changé"), "liens obsolètes");

    // Rechargement : saisie restaurée, aucun lien.
    await page.goto(base + "index.html");
    assert.equal(await page.evaluate(() => document.querySelector("#evt").value), "Noël famille Chouette 2");
    assert.equal(await page.evaluate(() => document.querySelectorAll(".pastille").length), 6);
    assert.equal(await page.evaluate(() => document.querySelectorAll(".lien").length), 0);

    // Nom d'événement vide : bouton désactivé.
    await page.evaluate(fill, "#evt", "   ");
    assert.equal(await page.evaluate(button), true);
    assert.match(await page.evaluate(status), /Donnez un nom/);

    // localStorage illisible : la page fonctionne quand même.
    await page.evaluate(() => localStorage.setItem("sous-le-sapin:saisie:v1", "{pas du json"));
    await page.goto(base + "index.html");
    assert.equal(await page.evaluate(() => document.querySelectorAll(".pastille").length), 0);

    // Polices servies par le site : chaque style se charge réellement.
    const fonts = await page.evaluate(async () => {
      const out = {};
      for (const f of ['600 1em "Playfair Display"', 'italic 600 1em "Playfair Display"', '400 1em "Source Sans 3"']) {
        const faces = await document.fonts.load(f, "Noël");
        out[f] = faces.length > 0 && faces.every((x) => x.status === "loaded");
      }
      return out;
    });
    for (const [f, ok] of Object.entries(fonts)) assert.ok(ok, `police non chargée : ${f}`);

    assert.deepEqual(page.errors, [], "aucune erreur JavaScript");
    await page.close();
  });

  await t.test("participant : le paquet révèle les noms au clic seulement", async () => {
    const page = await openPage(browser);
    const mine = links.find((l) => D.decodeResult(new URL(l.url).hash).a.length === 2);
    const data = D.decodeResult(new URL(mine.url).hash);
    await page.goto(mine.url);
    assert.equal(await page.evaluate(() => document.querySelector("h1").textContent), "Noël famille Chouette");
    assert.equal(await page.evaluate(() => document.querySelector(".pour").textContent.trim()), `Tirage de ${data.de}`);
    // Le mot de l'organisateur s'affiche avant l'ouverture, en texte brut, retours à la ligne compris.
    assert.equal(await page.evaluate(() => document.querySelector(".mot-texte").textContent), MOT);
    assert.equal(await page.evaluate(() => document.querySelector(".mot img")), null, "aucun HTML interprété");
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".mot-texte")).whiteSpace), "pre-line");
    assert.equal(await page.evaluate(() => document.querySelector("#destinataires")), null);
    const html = await page.evaluate(() => document.body.innerHTML);
    for (const name of data.a) assert.ok(!html.includes(`>${name}<`), `${name} visible avant le clic`);
    await page.screenshot("tirage-ferme");

    await page.evaluate(click, ".paquet");
    await page.waitFor(() => document.querySelectorAll("#destinataires .noms li").length > 0, "révélation", 4000);
    const names = await page.evaluate(() => [...document.querySelectorAll("#destinataires .noms li")].map((li) => li.textContent));
    assert.deepEqual(names, data.a);
    await new Promise((r) => setTimeout(r, 700));
    await page.screenshot("tirage-ouvert");
    assert.match(await page.evaluate(() => document.querySelector(".attention").textContent), /avant de montrer cette page/);

    // Tirage caché pour montrer la page : les noms quittent la page, le Père Noël reste.
    const namesInPage = (list) => list.filter((n) => document.body.innerHTML.includes(`>${n}<`));
    await page.evaluate(clickText, "Cacher mon tirage");
    await page.waitFor(() => document.querySelector(".noms-caches"), "tirage caché");
    assert.deepEqual(await page.evaluate(namesInPage, data.a), [], "noms encore dans la page");
    assert.equal(await page.evaluate(() => document.querySelector(".paquet.ouvert") !== null), true, "le paquet reste ouvert");
    assert.match(await page.evaluate(() => document.querySelector(".attention").textContent), /tu peux montrer la page/);
    await page.screenshot("tirage-cache");
    // Refermer puis rouvrir (pour rejouer le Père Noël) garde le tirage caché.
    await page.evaluate(clickText, "Refermer le paquet");
    await page.evaluate(click, ".paquet");
    await page.waitFor(() => document.querySelector("#destinataires .noms-caches"), "réouverture, toujours caché", 4000);
    assert.deepEqual(await page.evaluate(namesInPage, data.a), [], "noms revenus à la réouverture");
    await page.evaluate(clickText, "Afficher mon tirage");
    await page.waitFor((n) => document.querySelectorAll("#destinataires .noms li").length === n, "tirage réaffiché", 4000, data.a.length);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  await t.test("participant : le Père Noël sort du paquet, sans rien gêner", async () => {
    const page = await openPage(browser);
    for (const [cas, m] of [["sans mot", undefined], ["avec mot", "Budget 20 €"]]) {
      await page.goto(base + "tirage.html#" + D.encodeResult({ evt: "Noël", de: "Paul", a: ["Zoé", "Léa"], t: "nuit", m }));
      await page.waitFor(() => document.querySelector(".surprise img")?.complete, `${cas} : image chargée`);
      assert.ok(await page.evaluate(() => document.querySelector(".surprise img").naturalWidth > 0), `${cas} : image lisible`);
      // Caché dans le paquet tant qu'il est fermé.
      const visible = () => {
        const img = document.querySelector(".surprise img").getBoundingClientRect();
        const cadre = document.querySelector(".surprise").getBoundingClientRect();
        return img.top < cadre.bottom - 1;
      };
      assert.equal(await page.evaluate(visible), false, `${cas} : visible avant l'ouverture`);
      await page.evaluate(click, ".paquet");
      await page.waitFor(() => document.querySelectorAll("#destinataires .noms li").length === 2, "révélation", 4000);
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(await page.evaluate(visible), true, `${cas} : sorti du paquet`);
      // Ne recouvre ni ce qui est au-dessus (« Tirage de … », le mot), ni les noms, ni le bouton « Refermer », et ne prend aucun clic.
      const gene = await page.evaluate(() => {
        const s = document.querySelector(".surprise").getBoundingClientRect();
        const img = document.querySelector(".surprise img").getBoundingClientRect();
        const avant = [...document.querySelectorAll(".pour, .mot")].pop().getBoundingClientRect(); // le dernier bloc au-dessus
        const d = document.querySelector("#destinataires").getBoundingClientRect();
        return {
          dessus: img.top < avant.bottom,
          noms: s.bottom > d.top,
          clics: getComputedStyle(document.querySelector(".surprise")).pointerEvents,
        };
      });
      assert.deepEqual(gene, { dessus: false, noms: false, clics: "none" }, cas);
      await page.screenshot(`tirage-pere-noel-${m ? "mot" : "simple"}`);
    }
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  await t.test("participant : sons de l'ouverture, coupables et retenus", async () => {
    const page = await openPage(browser);
    const url = base + "tirage.html#" + D.encodeResult({ evt: "Noël", de: "Paul", a: ["Zoé"], t: "nuit" });
    // play() est remplacé par un relevé : on vérifie ce qui serait joué, sans haut-parleur.
    const espion = () => {
      window.__sons = [];
      HTMLMediaElement.prototype.play = function () {
        window.__sons.push(this.getAttribute("src"));
        return Promise.resolve();
      };
      return true;
    };
    const sons = () => window.__sons;
    await page.goto(url);
    await page.evaluate(espion);
    assert.equal(await page.evaluate(() => document.querySelector(".bouton-son").getAttribute("aria-pressed")), "true", "son activé par défaut");
    await page.evaluate(click, ".paquet");
    await page.waitFor(() => window.__sons.length === 2, "papier puis cloche", 3000);
    assert.deepEqual(await page.evaluate(sons), ["sons/ouverture-papier.mp3", "sons/pere-noel-cloche.mp3"]);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll("audio")].every((a) => !a.loop)), "aucun son ne boucle");
    await page.waitFor(() => [...document.querySelectorAll("audio")].every((a) => a.readyState >= 1 && a.duration > 0), "fichiers audio lisibles");

    // Son coupé : rien ne joue, et le choix survit au rechargement.
    await page.waitFor(() => document.querySelector("#destinataires"), "révélation", 4000);
    await page.evaluate(clickText, "Refermer le paquet");
    await page.evaluate(click, ".bouton-son");
    await page.goto(url);
    await page.evaluate(espion);
    assert.equal(await page.evaluate(() => document.querySelector(".bouton-son").textContent.trim()), "Son coupé");
    await page.evaluate(click, ".paquet");
    await page.waitFor(() => document.querySelector("#destinataires"), "révélation", 4000);
    assert.deepEqual(await page.evaluate(sons), [], "aucun son quand il est coupé");
    await page.evaluate(click, ".bouton-son"); // on remet le son pour les tests suivants
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  await t.test("participant : lien abîmé ou vide, sans erreur JavaScript", async () => {
    const page = await openPage(browser);
    for (const hash of ["#abc", "#%%%", "#" + links[0].url.split("#")[1].slice(0, -6), "#eyJldnQiOjF9"]) {
      await page.goto(base + "tirage.html" + hash);
      await page.waitFor(() => document.querySelector("h1")?.textContent === "Ce lien semble abîmé", "message lien abîmé " + hash);
    }
    await page.screenshot("tirage-abime");
    await page.goto(base + "tirage.html");
    await page.waitFor(() => document.querySelector("h1")?.textContent === "Aucun tirage dans ce lien", "message lien vide");
    // Changer le # sur la même page met à jour l'affichage.
    await page.evaluate((u) => (location.hash = u.split("#")[1]), links[0].url);
    await page.waitFor(() => document.querySelector(".pour"), "lecture après hashchange");
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  await t.test("sauvegarde de l'organisateur : lien organisateur et fichier redonnent les mêmes liens", async () => {
    const page = await openPage(browser);
    const data = () => Alpine.$data(document.querySelector("[x-data]"));
    const leaving = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const stubs = () => {
      window.__copie = [];
      window.__fichiers = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => window.__copie.push(t) }, configurable: true });
      URL.createObjectURL = (blob) => {
        window.__blob = blob;
        return "blob:capture";
      };
      HTMLAnchorElement.prototype.click = async function () {
        window.__fichiers.push({ name: this.download, text: await window.__blob.text() });
      };
    };
    await page.goto(base + "index.html");
    await page.evaluate(() =>
      localStorage.setItem(
        "sous-le-sapin:saisie:v1",
        JSON.stringify({ evt: "Réveillon des cousins", participants: ["Marie", "Paul", "Léa", "Hugo", "Inès"], k: 2, exclusions: [], noReciprocity: false, ambiance: "jour" })
      )
    );
    await page.goto(base + "index.html");
    assert.equal(await page.evaluate(leaving), false, "rien à perdre avant le tirage");
    await page.evaluate(click, "button[type=submit]");
    await page.waitFor(() => document.querySelectorAll(".lien").length === 5, "liens");
    const originals = await page.evaluate(() => Alpine.$data(document.querySelector("[x-data]")).links.map((l) => l.url));
    assert.equal(await page.evaluate(leaving), true, "avertissement avant de perdre les liens");
    await page.screenshot("sauvegarde-avant");

    // Lien organisateur sans mot de passe.
    await page.evaluate(stubs);
    await page.evaluate(clickText, "Copier le lien organisateur");
    await page.waitFor(() => window.__copie.length === 1, "lien organisateur copié");
    const orga = await page.evaluate(() => window.__copie[0]);
    assert.match(orga, /\/index\.html#orga=[A-Za-z0-9_-]+$/);
    assert.equal(await page.evaluate(leaving), false, "plus d'avertissement une fois la sauvegarde gardée");
    assert.ok(!orga.includes(originals[0].split("#")[1]), "le lien organisateur ne contient pas les liens en clair");

    // Fichier sans mot de passe : lien organisateur + liens des participants.
    await page.evaluate(clickText, "Télécharger la sauvegarde (.txt)");
    await page.waitFor(() => window.__fichiers.length === 1, "fichier");
    const file = await page.evaluate(() => window.__fichiers[0]);
    assert.equal(file.name, "sous-le-sapin-reveillon-des-cousins-sauvegarde.txt");
    assert.match(file.text, /Événement : Réveillon des cousins/);
    assert.match(file.text, /index\.html#orga=/);
    for (const url of originals) assert.ok(file.text.includes(url), "lien de participant dans le fichier");

    // Avec mot de passe : le fichier ne contient plus aucun lien en clair.
    await page.evaluate(fill, "#mdp", "Sapin 2026");
    await page.evaluate(clickText, "Copier le lien organisateur");
    await page.waitFor(() => window.__copie.length === 2, "lien organisateur chiffré copié", 15000);
    const orgaChiffre = await page.evaluate(() => window.__copie[1]);
    await page.evaluate(clickText, "Télécharger la sauvegarde (.txt)");
    await page.waitFor(() => window.__fichiers.length === 2, "fichier chiffré", 15000);
    const fileChiffre = await page.evaluate(() => window.__fichiers[1]);
    assert.doesNotMatch(fileChiffre.text, /tirage\.html#/, "aucun lien de participant en clair");
    assert.match(fileChiffre.text, /protégé par un mot de passe/);
    assert.match(fileChiffre.text, /Participants : Marie, Paul, Léa, Hugo, Inès/);
    assert.deepEqual(await page.evaluate(() => JSON.stringify(localStorage)).then((s) => /orga=|tirage\.html/.test(s)), false, "rien dans localStorage");
    await page.screenshot("sauvegarde-apres");

    // Réouverture sans mot de passe : mêmes liens, barre d'adresse nettoyée, formulaire masqué.
    const p2 = await openPage(browser);
    await p2.goto(orga);
    await p2.waitFor(() => document.querySelectorAll(".lien").length === 5, "liens récupérés");
    assert.deepEqual(await p2.evaluate(() => Alpine.$data(document.querySelector("[x-data]")).links.map((l) => l.url)), originals);
    assert.equal(await p2.evaluate(() => location.hash), "", "sauvegarde retirée de la barre d'adresse");
    assert.equal(await p2.evaluate(() => getComputedStyle(document.querySelector("form.carte")).display), "none");
    assert.equal(await p2.evaluate(() => document.querySelector("#t-res").textContent.trim()), "Réveillon des cousins");
    assert.doesNotMatch(await p2.evaluate(() => document.body.innerText), /gâtes|→/);
    await p2.evaluate(stubs);
    await p2.evaluate(() => document.querySelector(".lien .bouton-secondaire").click());
    await p2.waitFor(() => window.__copie.length === 1, "copie après récupération");
    assert.equal(await p2.evaluate(() => window.__copie[0]), originals[0]);
    await p2.screenshot("sauvegarde-recuperee");

    // Réouverture avec mot de passe : faux, puis bon.
    await p2.goto(base + "index.html");
    await p2.evaluate((u) => (location.hash = u.split("#")[1]), orgaChiffre); // collé dans un onglet déjà ouvert
    await p2.waitFor(() => document.querySelector("#mdp-recup"), "demande de mot de passe");
    await p2.screenshot("sauvegarde-mot-de-passe");
    await p2.evaluate(fill, "#mdp-recup", "sapin 2026");
    await p2.evaluate(click, ".recuperation button[type=submit]");
    await p2.waitFor(() => document.querySelector(".recuperation .message-erreur")?.textContent === "Mot de passe incorrect.", "mot de passe refusé", 15000);
    await p2.evaluate(fill, "#mdp-recup", "Sapin 2026");
    await p2.evaluate(click, ".recuperation button[type=submit]");
    await p2.waitFor(() => document.querySelectorAll(".lien").length === 5, "liens récupérés avec mot de passe", 15000);
    assert.deepEqual(await p2.evaluate(() => Alpine.$data(document.querySelector("[x-data]")).links.map((l) => l.url)), originals);

    // Lien organisateur abîmé.
    await p2.goto(base + "index.html#orga=" + orga.split("#orga=")[1].slice(0, 20));
    await p2.waitFor(() => /abîmé/.test(document.querySelector(".recuperation")?.innerText || ""), "lien organisateur abîmé");
    await p2.evaluate(clickText, "Organiser un nouveau tirage");
    await p2.waitFor(() => getComputedStyle(document.querySelector("form.carte")).display !== "none", "retour au formulaire");

    assert.deepEqual(page.errors, []);
    assert.deepEqual(p2.errors, []);
    await p2.close();
    await page.close();
  });

  await t.test("CSP : un script injecté dans la page ne s'exécute pas", async () => {
    const page = await openPage(browser);
    await page.goto(links[0].url);
    const ran = await page.evaluate(async () => {
      window.__injecte = false;
      const s = document.createElement("script");
      s.textContent = "window.__injecte = true";
      document.body.appendChild(s);
      const img = document.createElement("img");
      img.src = "https://exemple.invalid/pixel.png"; // fuite vers un serveur tiers
      document.body.appendChild(img);
      await new Promise((r) => setTimeout(r, 200));
      return window.__injecte;
    });
    assert.equal(ran, false, "le script en ligne a été exécuté");
    assert.ok(page.errors.some((e) => e.startsWith("CSP : script-src")), "violation script-src signalée");
    assert.ok(page.errors.some((e) => e.startsWith("CSP : img-src")), "violation img-src signalée");
    await page.close();
  });

  await t.test("moins d'animations : pas de neige, révélation immédiate", async () => {
    const page = await openPage(browser, { reducedMotion: true });
    await page.goto(links[1].url);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".neige")).display), "none");
    await page.evaluate(click, ".paquet");
    await page.waitFor(() => document.querySelector("#destinataires"), "révélation immédiate", 300);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  for (const theme of ["jour", "nuit"]) {
    const expected = theme === "jour" ? "light" : "dark";
    await t.test(`téléphone, mode ${theme} : pas de défilement horizontal, contraste suffisant`, async () => {
      // Le réglage du système est l'inverse du thème attendu : il ne doit rien changer.
      const page = await openPage(browser, { width: 375, height: 760, mobile: true, dark: theme === "jour" });
      await page.goto(base + "index.html");
      await page.evaluate((ambiance) => {
        localStorage.setItem(
          "sous-le-sapin:saisie:v1",
          JSON.stringify({ evt: "Réveillon des cousins", msg: "Budget 25 € par cadeau. Échange le 24 décembre au soir chez Mamie et Papi, 12 rue des Sapins.\nPensez aux papiers cadeaux recyclés et à une petite carte écrite à la main !", participants: ["Marie", "Paul", "Léa", "Hugo", "Éloïse-Anne de La Fontaine"], k: 1, exclusions: [{ de: "Marie", a: "Paul", both: true }, { de: "Léa", a: "Hugo", both: false }], noReciprocity: false, ambiance })
        );
        if (ambiance === "jour") localStorage.setItem("sous-le-sapin:theme", "light");
        else localStorage.removeItem("sous-le-sapin:theme");
      }, theme);
      await page.goto(base + "index.html");
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), expected);
      assert.equal(await page.evaluate(() => document.querySelector(`.ambiance input:checked`).value), theme);
      assert.equal(await page.evaluate(noHorizontalScroll), true, "index : défilement horizontal");
      assert.deepEqual(await page.evaluate(contrastFailures), [], "index : contraste");
      await page.screenshot(`mobile-index-${theme}`);
      await page.evaluate(click, "button[type=submit]");
      await page.waitFor(() => document.querySelectorAll(".lien").length === 5, "liens");
      assert.equal(await page.evaluate(noHorizontalScroll), true, "liens : défilement horizontal");
      assert.deepEqual(await page.evaluate(contrastFailures), [], "liens : contraste");
      await page.screenshot(`mobile-liens-${theme}`);
      const url = await page.evaluate(() => Alpine.$data(document.querySelector("[x-data]")).links[2].url);
      await page.evaluate(() => localStorage.removeItem("sous-le-sapin:theme"));

      // Le lien porte l'ambiance choisie par l'organisateur.
      await page.goto(url);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), expected, "ambiance du lien");
      assert.equal(await page.evaluate(noHorizontalScroll), true, "tirage : défilement horizontal");
      assert.deepEqual(await page.evaluate(contrastFailures), [], "tirage : contraste");
      await page.evaluate(click, ".paquet");
      await page.waitFor(() => document.querySelector("#destinataires"), "révélation", 4000);
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(await page.evaluate(noHorizontalScroll), true, "tirage ouvert : défilement horizontal");
      assert.deepEqual(await page.evaluate(contrastFailures), [], "tirage ouvert : contraste");
      await page.screenshot(`mobile-tirage-${theme}`);
      assert.deepEqual(page.errors, []);
      await page.close();
    });
  }

  await t.test("thème : nuit par défaut, choix du visiteur retenu, ambiance du lien prioritaire", async () => {
    const page = await openPage(browser, { dark: false }); // système réglé en clair
    const theme = () => document.documentElement.dataset.theme;
    const saved = () => localStorage.getItem("sous-le-sapin:theme");
    await page.goto(base + "index.html");
    await page.evaluate(() => localStorage.removeItem("sous-le-sapin:theme"));
    await page.goto(base + "index.html");
    assert.equal(await page.evaluate(theme), "dark", "nuit par défaut malgré le système en clair");
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(12, 24, 43)");

    // Le bouton bascule et le choix est retenu.
    await page.evaluate(click, "[data-theme-toggle]");
    assert.equal(await page.evaluate(theme), "light");
    assert.equal(await page.evaluate(saved), "light");
    await page.goto(base + "index.html");
    assert.equal(await page.evaluate(theme), "light", "choix retenu au rechargement");

    // Un lien « nuit » s'ouvre en nuit même si le visiteur préfère le jour ;
    // basculer sur cette page ne change pas sa préférence enregistrée.
    const nuit = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"], t: "nuit" });
    await page.goto(base + "tirage.html#" + nuit);
    assert.equal(await page.evaluate(theme), "dark");
    await page.evaluate(click, "[data-theme-toggle]");
    assert.equal(await page.evaluate(theme), "light");
    assert.equal(await page.evaluate(saved), "light");
    await page.evaluate(() => localStorage.setItem("sous-le-sapin:theme", "dark"));
    const jour = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"], t: "jour" });
    await page.goto(base + "tirage.html#" + jour);
    assert.equal(await page.evaluate(theme), "light");
    await page.evaluate(click, "[data-theme-toggle]");
    assert.equal(await page.evaluate(saved), "dark", "préférence du visiteur intacte");

    // Lien sans ambiance (ancien format) : préférence du visiteur, sinon nuit.
    const ancien = Buffer.from(JSON.stringify({ evt: "Noël", de: "Marie", a: ["Paul"] })).toString("base64url");
    await page.goto(base + "tirage.html#" + ancien);
    assert.equal(await page.evaluate(theme), "dark");
    await page.evaluate(() => localStorage.removeItem("sous-le-sapin:theme"));
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  await t.test("bureau, mode nuit : captures", async () => {
    const page = await openPage(browser, { dark: true });
    await page.goto(base + "index.html");
    assert.deepEqual(await page.evaluate(contrastFailures), []);
    await page.screenshot("bureau-index-nuit");
    await page.goto(links[0].url);
    await page.evaluate(click, ".paquet");
    await page.waitFor(() => document.querySelector("#destinataires"), "révélation", 4000);
    await new Promise((r) => setTimeout(r, 700));
    await page.screenshot("bureau-tirage-nuit");
    assert.deepEqual(page.errors, []);
    await page.close();
  });
});
