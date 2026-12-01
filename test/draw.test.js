"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../draw.js");

/* Générateur pseudo-aléatoire reproductible (mulberry32). */
function seeded(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/*
 * Liens et sauvegardes fabriqués à la main, d'après le format documenté dans draw.js,
 * pour tester ce que la page accepte d'un lien forgé.
 */
const LINK_CHECK = 0x811c9dc5;
const BACKUP_CHECK = 0x050c5d1f;

function fnv(bytes, start) {
  let h = start;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return Buffer.from([(h >>> 8) & 0xff, h & 0xff]);
}

/** Ajoute (ou remplace, avec replace) l'empreinte de 2 octets. */
function sealed(body, start, replace = false) {
  const b = replace ? body.subarray(0, body.length - 2) : body;
  return Buffer.concat([b, fnv(b, start)]);
}

/** texts : [événement, offreur, destinataires…, mot]. */
function forgeLink({ v = 1, t = 0, k, s = Buffer.alloc(16, 7), texts, raw }) {
  const text = raw || Buffer.from(texts.join("\0"));
  const head = Buffer.from([v, t, k === undefined ? texts.length - 3 : k]);
  return sealed(Buffer.concat([head, s, text]), LINK_CHECK).toString("base64url");
}

/* Vérification indépendante de draw.js : chaque règle, écrite à plat. */
function checkRules(cfg, assignment) {
  const { participants, k } = cfg;
  const forbidden = new Set();
  for (const ex of cfg.exclusions) {
    forbidden.add(ex.de + "→" + ex.a);
    if (ex.both) forbidden.add(ex.a + "→" + ex.de);
  }
  assert.deepEqual(Object.keys(assignment).sort(), participants.slice().sort());
  const received = Object.fromEntries(participants.map((p) => [p, 0]));
  for (const giver of participants) {
    const list = assignment[giver];
    assert.equal(list.length, k, `${giver} offre à ${list.length} personnes au lieu de ${k}`);
    assert.equal(new Set(list).size, k, `${giver} tire deux fois la même personne`);
    for (const r of list) {
      assert.ok(participants.includes(r), `${r} inconnu`);
      assert.notEqual(r, giver, `${giver} se tire soi-même`);
      assert.ok(!forbidden.has(giver + "→" + r), `exclusion ${giver}→${r} non respectée`);
      if (cfg.noReciprocity) {
        assert.ok(!assignment[r].includes(giver), `réciprocité ${giver}⇄${r}`);
      }
      received[r]++;
    }
  }
  for (const p of participants) assert.equal(received[p], k, `${p} reçoit ${received[p]} cadeaux`);
}

/* Énumération complète, pour les petites configurations. */
function bruteForcePossible(cfg) {
  const { participants, k } = cfg;
  const n = participants.length;
  const allowed = D.buildAllowed(cfg);
  const combos = (arr, size) => {
    if (size === 0) return [[]];
    const res = [];
    arr.forEach((x, i) => combos(arr.slice(i + 1), size - 1).forEach((c) => res.push([x, ...c])));
    return res;
  };
  const options = [];
  for (let i = 0; i < n; i++) {
    const cand = [];
    for (let j = 0; j < n; j++) if (allowed[i][j]) cand.push(j);
    options.push(combos(cand, k));
  }
  const pick = new Array(n);
  const rec = (i) => {
    if (i === n) {
      const inCount = new Array(n).fill(0);
      for (let g = 0; g < n; g++) for (const r of pick[g]) inCount[r]++;
      if (inCount.some((c) => c !== k)) return false;
      if (cfg.noReciprocity) {
        for (let g = 0; g < n; g++) for (const r of pick[g]) if (pick[r].includes(g)) return false;
      }
      return true;
    }
    for (const o of options[i]) {
      pick[i] = o;
      if (rec(i + 1)) return true;
    }
    return false;
  };
  return rec(0);
}

const famille = {
  participants: ["Marie", "Paul", "Léa", "Hugo", "Inès", "Tom", "Chloé"],
  k: 2,
  exclusions: [
    { de: "Marie", a: "Paul", both: true },
    { de: "Léa", a: "Hugo", both: true },
    { de: "Tom", a: "Chloé", both: false },
  ],
  noReciprocity: false,
};

test("de nombreux tirages respectent toutes les règles (k = 2, exclusions)", () => {
  const rng = seeded(1);
  for (let t = 0; t < 300; t++) checkRules(famille, D.draw(famille, { rng }));
});

test("de nombreux tirages respectent la non-réciprocité", () => {
  const rng = seeded(2);
  const cfg = { ...famille, noReciprocity: true };
  for (let t = 0; t < 300; t++) checkRules(cfg, D.draw(cfg, { rng }));
});

test("k = 1 et k = 3 fonctionnent aussi", () => {
  const rng = seeded(3);
  for (const k of [1, 3]) {
    const cfg = { ...famille, k };
    for (let t = 0; t < 100; t++) checkRules(cfg, D.draw(cfg, { rng }));
  }
});

test("grand groupe : 60 personnes, k = 5, 40 couples, sans réciprocité, sans s'enliser", () => {
  const participants = Array.from({ length: 60 }, (_, i) => "Invité " + (i + 1));
  const exclusions = Array.from({ length: 40 }, (_, e) => ({
    de: participants[(2 * e) % 60],
    a: participants[(2 * e + 1) % 60],
    both: true,
  }));
  const cfg = { participants, k: 5, exclusions, noReciprocity: true };
  const start = Date.now();
  assert.equal(D.checkFeasibility(cfg).status, "ok");
  const rng = seeded(8);
  for (let t = 0; t < 5; t++) checkRules(cfg, D.draw(cfg, { rng }));
  assert.ok(Date.now() - start < 3000, `trop lent : ${Date.now() - start} ms`);
});

test("validateAssignment repère un résultat qui enfreint les règles", () => {
  const cfg = { participants: ["A", "B", "C"], k: 1, exclusions: [], noReciprocity: false };
  assert.deepEqual(D.validateAssignment(cfg, { A: ["B"], B: ["C"], C: ["A"] }), []);
  assert.ok(D.validateAssignment(cfg, { A: ["A"], B: ["C"], C: ["B"] }).length > 0);
  assert.ok(D.validateAssignment(cfg, { A: ["B"], B: ["A"], C: ["A"] }).length > 0);
  const noRecip = { ...cfg, participants: ["A", "B", "C", "D"], noReciprocity: true };
  assert.ok(D.validateAssignment(noRecip, { A: ["B"], B: ["A"], C: ["D"], D: ["C"] }).length > 0);
});

test("le tirage n'a pas de motif devinable (pas de cercle fixe)", () => {
  const rng = seeded(4);
  const cfg = { participants: ["A", "B", "C", "D", "E", "F"], k: 1, exclusions: [], noReciprocity: false };
  const counts = {};
  const runs = 1200;
  let circle = 0;
  for (let t = 0; t < runs; t++) {
    const res = D.draw(cfg, { rng });
    counts[res.A[0]] = (counts[res.A[0]] || 0) + 1;
    // « Chacun offre à la personne suivante » dans l'ordre de saisie.
    if (cfg.participants.every((p, i) => res[p][0] === cfg.participants[(i + 1) % 6])) circle++;
  }
  // A peut tirer chacun des 5 autres, chacun assez souvent.
  for (const p of ["B", "C", "D", "E", "F"]) {
    assert.ok(counts[p] > runs * 0.1, `A tire ${p} seulement ${counts[p] || 0} fois sur ${runs}`);
  }
  assert.ok(circle < runs * 0.05, "le cercle dans l'ordre de saisie revient trop souvent");
});

test("impossible : k trop grand", () => {
  const r = D.checkFeasibility({ participants: ["Marie", "Paul", "Léa"], k: 3, exclusions: [], noReciprocity: false });
  assert.equal(r.status, "impossible");
  assert.match(r.message, /Avec 3 tirages, il faut au moins 4 participants/);
  assert.throws(() => D.draw({ participants: ["Marie", "Paul", "Léa"], k: 3, exclusions: [] }));
});

test("impossible : une personne n'a pas assez de destinataires", () => {
  const r = D.checkFeasibility({
    participants: ["Marie", "Paul", "Léa", "Hugo"],
    k: 3,
    exclusions: [{ de: "Marie", a: "Paul", both: false }],
    noReciprocity: false,
  });
  assert.equal(r.status, "impossible");
  assert.equal(r.message, "Avec 3 tirages, Marie n'a que 2 destinataires possibles.");
});

test("impossible : une personne n'a pas assez d'offreurs possibles", () => {
  const r = D.checkFeasibility({
    participants: ["Marie", "Paul", "Léa", "Hugo"],
    k: 2,
    exclusions: [
      { de: "Paul", a: "Marie", both: false },
      { de: "Léa", a: "Marie", both: false },
    ],
    noReciprocity: false,
  });
  assert.equal(r.status, "impossible");
  assert.match(r.message, /Marie ne peut être tiré·e que par 1 personne/);
});

test("impossible : trop d'exclusions, détecté par le flot", () => {
  // Marie et Paul ne peuvent offrir qu'à Léa, qui ne reçoit qu'un cadeau.
  const cfg = {
    participants: ["Marie", "Paul", "Léa", "Hugo"],
    k: 1,
    exclusions: [
      { de: "Marie", a: "Paul", both: true },
      { de: "Marie", a: "Hugo", both: false },
      { de: "Paul", a: "Hugo", both: false },
    ],
    noReciprocity: false,
  };
  const r = D.checkFeasibility(cfg);
  assert.equal(r.status, "impossible");
  assert.match(r.message, /Trop d'exclusions/);
  assert.match(r.message, /Marie/);
  assert.match(r.message, /Paul/);
});

test("impossible : non-réciprocité avec trop peu de participants", () => {
  const r = D.checkFeasibility({ participants: ["Marie", "Paul", "Léa", "Hugo"], k: 2, exclusions: [], noReciprocity: true });
  assert.equal(r.status, "impossible");
  assert.match(r.message, /Sans réciprocité, avec 2 tirages, il faut au moins 5 participants/);
});

test("impossible : non-réciprocité, détecté par la recherche exhaustive", () => {
  // Marie ne peut offrir qu'à Paul ; seul Hugo peut offrir à Léa ; sans réciprocité
  // Léa doit alors offrir à Paul, qui recevrait deux cadeaux.
  const cfg = {
    participants: ["Marie", "Paul", "Léa", "Hugo"],
    k: 1,
    exclusions: [
      { de: "Léa", a: "Marie", both: true },
      { de: "Paul", a: "Léa", both: false },
      { de: "Marie", a: "Hugo", both: false },
    ],
    noReciprocity: true,
  };
  assert.equal(D.checkFeasibility({ ...cfg, noReciprocity: false }).status, "ok");
  const r = D.checkFeasibility(cfg);
  assert.equal(r.status, "impossible");
  assert.match(r.message, /Sans réciprocité, aucune répartition/);
});

test("limite de temps atteinte : « probablement impossible », jamais « impossible »", () => {
  const cfg = { ...famille, noReciprocity: true };
  const r = D.checkFeasibility(cfg, { timeLimitMs: -1 });
  assert.equal(r.status, "probably-impossible");
  assert.match(r.message, /probablement impossible/);
});

test("la faisabilité correspond à une énumération complète sur de petits cas", () => {
  const rng = seeded(5);
  const letters = ["A", "B", "C", "D", "E"];
  let possible = 0, impossible = 0;
  for (let t = 0; t < 400; t++) {
    const n = 2 + Math.floor(rng() * 4);
    const k = 1 + Math.floor(rng() * 2);
    const participants = letters.slice(0, n);
    const exclusions = [];
    const ne = Math.floor(rng() * 6);
    for (let e = 0; e < ne; e++) {
      const a = Math.floor(rng() * n), b = Math.floor(rng() * n);
      if (a !== b) exclusions.push({ de: participants[a], a: participants[b], both: rng() < 0.3 });
    }
    const cfg = { participants, k, exclusions, noReciprocity: rng() < 0.5 };
    const expected = k <= n - 1 && bruteForcePossible(cfg);
    const r = D.checkFeasibility(cfg, { timeLimitMs: 5000 });
    assert.equal(r.status, expected ? "ok" : "impossible", JSON.stringify(cfg) + " → " + r.message);
    if (expected) {
      possible++;
      checkRules(cfg, D.draw(cfg, { rng }));
    } else {
      impossible++;
    }
  }
  assert.ok(possible > 50 && impossible > 50, `cas peu variés : ${possible} possibles, ${impossible} impossibles`);
});

test("accents : noms, nom d'événement et liens", () => {
  const cfg = {
    participants: ["Éloïse", "Zoé", "Gaëlle", "Noël", "François", "Ångström"],
    k: 2,
    exclusions: [{ de: "Éloïse", a: "Noël", both: true }],
    noReciprocity: true,
  };
  const rng = seeded(6);
  for (let t = 0; t < 50; t++) checkRules(cfg, D.draw(cfg, { rng }));
  const evt = "Noël chez Mémé 🎄";
  const payload = { evt, de: "Éloïse", a: ["Zoé", "François"] };
  const code = D.encodeResult(payload);
  assert.match(code, /^[A-Za-z0-9_-]+$/, "base64url sans + / =");
  assert.deepEqual(D.decodeResult(code), payload);
  // Le format est bien celui annoncé : version, ambiance, nombre de destinataires, sel,
  // textes séparés par un octet nul, empreinte.
  const bytes = Buffer.from(code, "base64url");
  assert.deepEqual([...bytes.subarray(0, 3)], [1, 0, 2]);
  assert.equal(bytes.subarray(19, -2).toString("utf8"), [evt, "Éloïse", "Zoé", "François", ""].join("\0"));
  assert.deepEqual(bytes.subarray(-2), fnv(bytes.subarray(0, -2), LINK_CHECK));
  // L'ancien format (JSON en base64url) n'est plus lu.
  assert.equal(D.decodeResult(Buffer.from(JSON.stringify(payload)).toString("base64url")), null);
});

test("un participant ne peut pas reconstruire le lien d'un autre", () => {
  const evt = "Noël famille Chouette";
  const participants = ["Marie", "Paul", "Léa", "Hugo", "Inès"];
  const cfg = { participants, k: 2, exclusions: [], noReciprocity: false };
  const assignment = D.draw(cfg);
  const links = Object.fromEntries(participants.map((p) => [p, D.encodeResult({ evt, de: p, a: assignment[p] })]));

  // Marie connaît le format et son propre lien : elle fabrique tous les liens possibles pour Paul.
  const others = participants.filter((p) => p !== "Paul");
  const candidates = [];
  for (let i = 0; i < others.length; i++) {
    for (let j = i + 1; j < others.length; j++) {
      for (const a of [[others[i], others[j]], [others[j], others[i]]]) {
        candidates.push(D.encodeResult({ evt, de: "Paul", a }));
        candidates.push(forgeLink({ texts: [evt, "Paul", ...a, ""] }));
      }
    }
  }
  assert.ok(!candidates.includes(links.Paul), "le lien de Paul a pu être reconstruit");

  // Le même tirage encodé deux fois donne deux liens différents.
  assert.notEqual(D.encodeResult({ evt, de: "Paul", a: assignment.Paul }), links.Paul);

  // Les sels sont indépendants d'un lien à l'autre (128 bits, jamais répétés).
  const salts = new Set();
  for (let t = 0; t < 2000; t++) salts.add(D.randomSalt());
  assert.equal(salts.size, 2000);
  for (const s of salts) assert.match(s, /^[A-Za-z0-9_-]{22}$/);
  const marie = D.parseLink(links.Marie);
  const paul = D.parseLink(links.Paul);
  assert.notEqual(marie.s, paul.s);

  // Le lien de Marie ne contient que son propre tirage.
  assert.deepEqual(Object.keys(marie), ["evt", "de", "a", "s"]);
  assert.deepEqual(marie.a, assignment.Marie);
});

test("germe : chaque sel en est dérivé, tous différents, et rien ne le révèle", async () => {
  const results = [{ de: "Marie", a: ["Paul"] }, { de: "Paul", a: ["Léa"] }, { de: "Léa", a: ["Marie"] }];
  const { seed, codes } = await D.encodeDraw({ evt: "Noël", t: "nuit" }, results);
  assert.match(seed, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(codes.map((c) => c.name), ["Marie", "Paul", "Léa"]);
  const parts = codes.map((c) => D.parseLink(c.code));
  for (const p of parts) assert.equal(p.s, await D.deriveSalt(seed, p.de));
  assert.equal(new Set(parts.map((p) => p.s)).size, 3, "un sel par lien");
  assert.equal(await D.deriveSalt(seed, "marie"), parts[0].s, "la casse ne change pas le sel");
  for (const c of codes) assert.ok(!Buffer.from(c.code, "base64url").includes(Buffer.from(seed, "base64url")), "germe dans un lien");
  // Un nouveau tirage a un nouveau germe, donc d'autres sels.
  const again = await D.encodeDraw({ evt: "Noël", t: "nuit" }, results);
  assert.notEqual(again.seed, seed);
  assert.notEqual(D.parseLink(again.codes[0].code).s, parts[0].s);
  await assert.rejects(D.deriveSalt("court", "Marie"));
});

test("ambiance : portée par le lien, nuit par défaut côté organisateur", () => {
  assert.deepEqual(D.AMBIANCES, ["nuit", "jour"]);
  D.AMBIANCES.forEach((t, i) => {
    const code = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"], t });
    assert.deepEqual(D.decodeResult(code), { evt: "Noël", de: "Marie", a: ["Paul"], t });
    assert.equal(Buffer.from(code, "base64url")[1], i + 1, `octet d'ambiance de ${t}`);
  });
  // Ambiance inconnue : ignorée à l'encodage comme au décodage, le lien reste lisible.
  const unknown = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"], t: "arc-en-ciel" });
  assert.deepEqual(D.decodeResult(unknown), { evt: "Noël", de: "Marie", a: ["Paul"] });
  const forged = forgeLink({ t: 42, texts: ["Noël", "Marie", "Paul", ""] });
  assert.deepEqual(D.decodeResult(forged), { evt: "Noël", de: "Marie", a: ["Paul"] });
});

test("sécurité : noms spéciaux en JavaScript (__proto__, constructor…)", () => {
  const cfg = {
    participants: ["__proto__", "constructor", "toString", "hasOwnProperty", "Marie"],
    k: 2,
    exclusions: [{ de: "__proto__", a: "constructor", both: true }],
    noReciprocity: false,
  };
  const rng = seeded(9);
  for (let t = 0; t < 50; t++) checkRules(cfg, D.draw(cfg, { rng }));
  assert.equal(Object.prototype.polluted, undefined);
  const forged = forgeLink({ texts: ["Noël", "__proto__", "constructor", ""] });
  assert.deepEqual(D.decodeResult(forged), { evt: "Noël", de: "__proto__", a: ["constructor"] });
  assert.equal({}.polluted, undefined, "pas de pollution de prototype");
});

test("sécurité : caractères invisibles et d'inversion de sens retirés des noms", () => {
  assert.equal(D.cleanName("Ma‮rie\u0000‏"), "Marie");
  assert.equal(D.cleanName("⁦Paul⁩​"), "Paul");
  assert.equal(D.cleanName("‮​"), "", "un nom fait seulement d'invisibles est vide");
  // Les émojis composés gardent leurs liants (U+200D).
  assert.equal(D.cleanName("Famille 👨‍👩‍👧"), "Famille 👨‍👩‍👧");
  // Un lien forgé avec des invisibles est nettoyé à l'affichage.
  const code = forgeLink({ texts: ["No‮ël", "Ma‎rie", "Pa⁦ul", ""] });
  assert.deepEqual(D.decodeResult(code), { evt: "Noël", de: "Marie", a: ["Paul"] });
});

test("sécurité : un lien forgé hors des règles de l'organisateur est refusé", () => {
  const ok = { evt: "Noël", de: "Marie", a: ["Paul"] };
  assert.deepEqual(D.decodeResult(forgeLink({ texts: ["Noël", "Marie", "Paul", ""] })), ok);
  const refused = {
    "se tirer soi-même": { texts: ["Noël", "Marie", "Marie", ""] },
    "soi-même, autre casse": { texts: ["Noël", "Marie", "marie", ""] },
    "doublon": { texts: ["Noël", "Marie", "Paul", "paul", ""] },
    "trop de destinataires": { texts: ["Noël", "Marie", ...Array.from({ length: D.MAX_K + 1 }, (_, i) => "P" + i), ""] },
    "aucun destinataire": { texts: ["Noël", "Marie", ""] },
    "événement vide": { texts: ["", "Marie", "Paul", ""] },
    "événement trop long": { texts: ["x".repeat(D.MAX_EVENT_LENGTH + 1), "Marie", "Paul", ""] },
    "nom trop long": { texts: ["Noël", "x".repeat(D.MAX_NAME_LENGTH + 1), "Paul", ""] },
    "destinataire trop long": { texts: ["Noël", "Marie", "x".repeat(D.MAX_NAME_LENGTH + 1), ""] },
    "nombre de destinataires faux": { k: 2, texts: ["Noël", "Marie", "Paul", ""] },
    "champ en trop": { k: 1, texts: ["Noël", "Marie", "Paul", "mot", "encore"] },
    "autre version": { v: 2, texts: ["Noël", "Marie", "Paul", ""] },
    "texte qui n'est pas de l'UTF-8": { k: 1, raw: Buffer.from([0x4e, 0, 0x4d, 0, 0x50, 0, 0xff]) },
  };
  for (const [label, o] of Object.entries(refused)) assert.equal(D.decodeResult(forgeLink(o)), null, label);
  // Lien démesuré : refusé avant même d'être décodé.
  const huge = forgeLink({ texts: ["Noël", "Marie", "Paul", "x".repeat(10000)] });
  assert.ok(huge.length > D.MAX_LINK_LENGTH);
  assert.equal(D.decodeResult(huge), null);
  // Le plus long lien légitime possible tient dans la limite : tout au maximum,
  // avec des caractères de 3 octets en UTF-8 (le pire cas par caractère saisi).
  const longest = D.encodeResult({
    evt: "€".repeat(D.MAX_EVENT_LENGTH),
    de: "€".repeat(D.MAX_NAME_LENGTH),
    a: Array.from({ length: D.MAX_K }, (_, i) => "€".repeat(D.MAX_NAME_LENGTH - 2) + String(i).padStart(2, "0")),
    t: "jour",
    m: "€".repeat(D.MAX_MESSAGE_LENGTH),
  });
  assert.ok(longest.length <= D.MAX_LINK_LENGTH, `lien maximal : ${longest.length} caractères`);
  assert.notEqual(D.decodeResult(longest), null);
});

test("mot de l'organisateur : porté par le lien, nettoyé, limité", () => {
  const base = { evt: "Noël", de: "Marie", a: ["Paul"], t: "nuit" };
  const m = "Budget 20 €.\nÉchange le 24 au soir 🎄";
  const code = D.encodeResult({ ...base, m });
  assert.deepEqual(D.decodeResult(code), { ...base, m });
  assert.ok(Buffer.from(code, "base64url").subarray(19, -2).toString("utf8").endsWith("\0" + m), "le mot en dernier");

  // Facultatif : vide dans le lien s'il est vide ou fait seulement d'espaces.
  for (const empty of ["", "   \n\n  ", undefined]) {
    const c = D.encodeResult({ ...base, m: empty });
    assert.ok(Buffer.from(c, "base64url").subarray(19, -2).toString("utf8").endsWith("Paul\0"), JSON.stringify(empty));
    assert.deepEqual(D.decodeResult(c), base);
  }

  // Nettoyage : invisibles retirés, retours à la ligne gardés (deux lignes vides au plus).
  assert.equal(D.cleanMessage("  Budget‮ 20 €\r\n\r\n\r\n\r\nChez   Mamie​  "), "Budget 20 €\n\nChez Mamie");
  assert.equal(D.cleanMessage("<img src=x onerror=alert(1)>"), "<img src=x onerror=alert(1)>", "texte brut, affiché tel quel");

  // Un lien forgé avec un message trop long est refusé.
  const forge = (msg) => forgeLink({ t: 1, texts: ["Noël", "Marie", "Paul", msg] });
  assert.equal(D.decodeResult(forge("x".repeat(D.MAX_MESSAGE_LENGTH + 1))), null);
  assert.equal(D.decodeResult(forge("x".repeat(D.MAX_MESSAGE_LENGTH))).m.length, D.MAX_MESSAGE_LENGTH);
});

test("mot de l'organisateur : un lien typique reste court", () => {
  const code = D.encodeResult({
    evt: "Noël famille Chouette",
    de: "Marie",
    a: ["Paul", "Léa"],
    t: "nuit",
    m: "Budget 20 €, échange le 24 au soir chez Mamie. Pensez à emballer !",
  });
  const url = "https://kout95.github.io/secret-santa/tirage.html?c=" + code;
  assert.ok(url.length < 250, `lien de ${url.length} caractères`);
});

test("lien coupé ou modifié en route : refusé grâce à l'empreinte", () => {
  // Sel fixe : le test est le même à chaque lancement.
  const code = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"], m: "Budget 20 € chez Mamie", s: "A".repeat(22) });
  for (let cut = 1; cut < code.length - 4; cut++) assert.equal(D.decodeResult(code.slice(0, -cut)), null, `coupé de ${cut}`);
  // Une lettre du mot changée : le texte resterait lisible, l'empreinte le refuse.
  const bytes = Buffer.from(code, "base64url");
  bytes[bytes.length - 4] ^= 1;
  assert.equal(D.decodeResult(bytes.toString("base64url")), null);
});

/* ---------------- Sauvegarde de l'organisateur ---------------- */

/** Un tirage de 5 personnes : { seed, codes } comme le fait la page. */
async function sample(t = "nuit", m) {
  const evt = "Noël famille Chouette";
  const participants = ["Marie", "Paul", "Léa", "Hugo", "Éloïse"];
  const assignment = D.draw({ participants, k: 2, exclusions: [], noReciprocity: false });
  const { seed, codes } = await D.encodeDraw({ evt, t, m }, participants.map((de) => ({ de, a: assignment[de] })));
  return { seed, codes: codes.map((c) => c.code) };
}

/** Sauvegarde en clair fabriquée à la main (avec empreinte). */
function packBackup(obj) {
  const z = require("node:zlib").deflateRawSync(Buffer.from(JSON.stringify(obj)));
  return sealed(Buffer.concat([Buffer.from([1, 0]), z]), BACKUP_CHECK).toString("base64url");
}

test("sauvegarde sans mot de passe : mêmes liens, au caractère près", async () => {
  const { seed, codes } = await sample("jour");
  const backup = await D.createBackup(codes, { seed });
  assert.match(backup, /^[A-Za-z0-9_-]+$/);
  assert.equal(D.backupNeedsPassword(backup), false);
  const r = await D.readBackup(backup);
  assert.equal(r.status, "ok");
  assert.equal(r.evt, "Noël famille Chouette");
  assert.equal(r.t, "jour");
  assert.equal(r.seed, seed, "le germe revient, pour pouvoir resauvegarder");
  assert.deepEqual(r.codes.map((c) => c.code), codes, "liens reconstruits identiques");
  assert.deepEqual(r.codes.map((c) => c.name), ["Marie", "Paul", "Léa", "Hugo", "Éloïse"]);
});

test("sauvegarde avec mot de passe : chiffrée, inutilisable sans le bon mot de passe", async () => {
  const { seed, codes } = await sample();
  const backup = await D.createBackup(codes, { password: "Sapin-2026 ❄", seed });
  assert.equal(D.backupNeedsPassword(backup), true);
  assert.deepEqual(await D.readBackup(backup), { status: "password" });
  assert.deepEqual(await D.readBackup(backup, { password: "sapin-2026 ❄" }), { status: "wrong-password" });
  const r = await D.readBackup(backup, { password: "Sapin-2026 ❄" });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.codes.map((c) => c.code), codes);
  // Rien de lisible dans la sauvegarde chiffrée, pas même le germe.
  const raw = Buffer.from(backup, "base64url");
  for (const word of ["Marie", "Paul", "Noël", "Chouette"]) assert.ok(!raw.includes(Buffer.from(word)), word);
  assert.ok(!raw.includes(Buffer.from(seed, "base64url")), "germe en clair");
  // Deux sauvegardes du même tirage diffèrent (sel et IV aléatoires).
  assert.notEqual(await D.createBackup(codes, { password: "Sapin-2026 ❄", seed }), backup);
});

test("sauvegarde : courte, grâce au germe", async () => {
  const participants = ["Marie", "Paul", "Léa", "Hugo", "Inès", "Camille", "Lucas", "Zoé", "Jules", "Emma"];
  const assignment = D.draw({ participants, k: 1, exclusions: [], noReciprocity: false });
  const m = "Budget 25 € par cadeau. Échange le 24 décembre au soir chez Mamie.";
  const { seed, codes } = await D.encodeDraw({ evt: "Noël de la famille", t: "nuit", m }, participants.map((de) => ({ de, a: assignment[de] })));
  const backup = await D.createBackup(codes.map((c) => c.code), { password: "sapin", seed });
  const url = "https://kout95.github.io/secret-santa/index.html?orga=" + backup;
  assert.ok(url.length < 450, `lien organisateur de ${url.length} caractères pour 10 personnes`);
});

test("sauvegarde coupée en route : signalée comme telle, avant le mot de passe", async () => {
  const { seed, codes } = await sample();
  for (const password of ["", "secret"]) {
    const backup = await D.createBackup(codes, { password, seed });
    for (const cut of [1, 3, 10, 40]) {
      assert.deepEqual(await D.readBackup(backup.slice(0, -cut)), { status: "truncated" }, `${password || "en clair"}, coupée de ${cut}`);
    }
  }
});

test("sauvegarde : modifiée, abîmée ou forgée, elle est refusée sans exception", async () => {
  const { seed, codes } = await sample();
  const backup = await D.createBackup(codes, { password: "secret", seed });
  const bytes = Buffer.from(backup, "base64url");
  bytes[bytes.length - 3] ^= 1; // un bit change dans le chiffré…
  assert.equal((await D.readBackup(bytes.toString("base64url"), { password: "secret" })).status, "truncated", "…l'empreinte le voit");
  // Même avec une empreinte recalculée, le chiffrement authentifié le refuse.
  assert.equal((await D.readBackup(sealed(bytes, BACKUP_CHECK, true).toString("base64url"), { password: "secret" })).status, "wrong-password");
  const header = Buffer.from(backup, "base64url");
  header[1] = 0; // se faire passer pour une sauvegarde en clair
  assert.equal((await D.readBackup(sealed(header, BACKUP_CHECK, true).toString("base64url"))).status, "invalid");

  const g = D.randomSalt();
  const bad = {
    "doublon": { evt: "Noël", g, p: [["Marie", ["Paul"]], ["marie", ["Paul"]]] },
    "se tire soi-même": { evt: "Noël", g, p: [["Marie", ["Marie"]]] },
    "germe absent": { evt: "Noël", p: [["Marie", ["Paul"]]] },
    "germe invalide": { evt: "Noël", g: "court", p: [["Marie", ["Paul"]]] },
    "entrée avec un sel (ancien format)": { evt: "Noël", g, p: [["Marie", ["Paul"], g]] },
    "nom non textuel": { evt: "Noël", g, p: [[42, ["Paul"]]] },
    "destinataire non textuel": { evt: "Noël", g, p: [["Marie", [42]]] },
    "événement non textuel": { evt: 42, g, p: [["Marie", ["Paul"]]] },
    "événement trop long": { evt: "x".repeat(61), g, p: [["Marie", ["Paul"]]] },
    "liste vide": { evt: "Noël", g, p: [] },
    "pas une liste": { evt: "Noël", g, p: "Marie" },
  };
  assert.equal((await D.readBackup(packBackup({ evt: "Noël", g, p: [["Marie", ["Paul"]]] }))).status, "ok", "la fabrique à la main est juste");
  for (const [label, obj] of Object.entries(bad)) assert.equal((await D.readBackup(packBackup(obj))).status, "invalid", label);
  // Bombe de décompression : 50 Mo de zéros compressés en quelques ko.
  const z = require("node:zlib").deflateRawSync(Buffer.alloc(50 << 20));
  const bomb = sealed(Buffer.concat([Buffer.from([1, 0]), z]), BACKUP_CHECK).toString("base64url");
  assert.equal((await D.readBackup(bomb)).status, "invalid");
  for (const junk of ["", "abc", "!!!", "A".repeat(D.MAX_BACKUP_LENGTH + 1), null, 42]) {
    assert.equal((await D.readBackup(junk)).status, "invalid", String(junk).slice(0, 12));
  }
});

test("sauvegarde : le mot de l'organisateur est conservé", async () => {
  const m = "Budget 20 €\nChez Mamie";
  const { seed, codes } = await sample("nuit", m);
  const r = await D.readBackup(await D.createBackup(codes, { password: "x", seed }), { password: "x" });
  assert.equal(r.status, "ok");
  assert.equal(r.m, m);
  assert.deepEqual(r.codes.map((c) => c.code), codes);
  // Des liens avec des messages différents ne viennent pas du même tirage.
  const other = D.encodeResult({ evt: "Noël famille Chouette", de: "Zoé", a: ["Marie"], t: "nuit", m: "Autre", s: await D.deriveSalt(seed, "Zoé") });
  await assert.rejects(D.createBackup([...codes, other], { seed }));
});

test("sauvegarde : refusée si les liens ne viennent pas d'un même tirage", async () => {
  const { seed, codes } = await sample();
  const other = D.encodeResult({ evt: "Autre fête", de: "Zoé", a: ["Marie"], t: "nuit", s: await D.deriveSalt(seed, "Zoé") });
  await assert.rejects(D.createBackup([...codes, other], { seed }));
  await assert.rejects(D.createBackup([codes[0], codes[0]], { seed }));
  await assert.rejects(D.createBackup([], { seed }));
  // Sans le germe, ou avec celui d'un autre tirage, rien n'est sauvegardé.
  await assert.rejects(D.createBackup(codes));
  await assert.rejects(D.createBackup(codes, { seed: (await sample()).seed }));
  // Un lien au sel aléatoire (pas dérivé du germe) n'appartient pas au tirage.
  const stray = D.encodeResult({ evt: "Noël famille Chouette", de: "Zoé", a: ["Marie"], t: "nuit" });
  await assert.rejects(D.createBackup([...codes, stray], { seed }));
});

test("sauvegarde : un participant ne peut rien en tirer à partir de son lien", async () => {
  const { seed, codes } = await sample();
  const backup = await D.createBackup(codes, { seed });
  // Le lien de Marie ne contient rien de la sauvegarde. Il porte son sel, dérivé du germe
  // à sens unique : il ne permet de retrouver ni le germe ni le lien d'un autre.
  const marie = D.parseLink(codes[0]);
  assert.ok(!backup.includes(codes[0]));
  assert.equal(Object.keys(marie).sort().join(), "a,de,evt,s,t");
  assert.equal(D.decodeResult(backup), null, "une sauvegarde n'est pas un lien de participant");
  assert.equal((await D.readBackup(codes[0])).status, "invalid", "un lien de participant n'est pas une sauvegarde");
});

test("doublons : la casse ne distingue pas deux noms", () => {
  assert.equal(D.nameKey("  Léa "), D.nameKey("léa"));
  assert.equal(D.nameKey("Léa"), D.nameKey("Léa"), "forme décomposée = forme composée");
  assert.notEqual(D.nameKey("Léa"), D.nameKey("Lea"));
});

test("liens abîmés : null, jamais d'exception", () => {
  const good = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"], s: "A".repeat(22) });
  const bad = [
    "", "#", "%%%", "abc", "!!!!", good.slice(0, -3), good + "x", good + "xy",
    Buffer.from("pas un lien").toString("base64url"),
    Buffer.from(JSON.stringify({ evt: "Noël", de: "Marie", a: ["Paul"] })).toString("base64url"),
    Buffer.from([1, 0, 1]).toString("base64url"),
    Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url"),
    undefined, null, 42,
  ];
  for (const b of bad) assert.equal(D.decodeResult(b), null, `accepté à tort : ${b}`);
});

test("joinNames écrit une liste en français", () => {
  assert.equal(D.joinNames(["Paul"]), "Paul");
  assert.equal(D.joinNames(["Paul", "Léa"]), "Paul et Léa");
  assert.equal(D.joinNames(["Paul", "Léa", "Max"]), "Paul, Léa et Max");
});
