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
  assert.deepEqual(D.decodeResult("#" + code), payload);
  // Le format JSON est bien celui annoncé, plus le sel aléatoire « s ».
  const json = JSON.parse(Buffer.from(code, "base64url").toString("utf8"));
  assert.deepEqual(Object.keys(json), ["evt", "de", "a", "s"]);
  assert.deepEqual({ evt: json.evt, de: json.de, a: json.a }, payload);
  // Un lien sans sel (format de base) reste lisible.
  const plain = Buffer.from(JSON.stringify(payload)).toString("base64url");
  assert.deepEqual(D.decodeResult(plain), payload);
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
        candidates.push(Buffer.from(JSON.stringify({ evt, de: "Paul", a })).toString("base64url"));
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
  const marie = JSON.parse(Buffer.from(links.Marie, "base64url").toString("utf8"));
  const paul = JSON.parse(Buffer.from(links.Paul, "base64url").toString("utf8"));
  assert.notEqual(marie.s, paul.s);

  // Le lien de Marie ne contient que son propre tirage.
  assert.deepEqual(Object.keys(marie), ["evt", "de", "a", "s"]);
  assert.deepEqual(marie.a, assignment.Marie);
});

test("ambiance : portée par le lien, nuit par défaut côté organisateur", () => {
  assert.deepEqual(D.AMBIANCES, ["nuit", "jour"]);
  for (const t of D.AMBIANCES) {
    const code = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"], t });
    assert.deepEqual(D.decodeResult(code), { evt: "Noël", de: "Marie", a: ["Paul"], t });
    const json = JSON.parse(Buffer.from(code, "base64url").toString("utf8"));
    assert.deepEqual(Object.keys(json), ["evt", "de", "a", "t", "s"]);
  }
  // Ambiance inconnue : ignorée à l'encodage comme au décodage, le lien reste lisible.
  const unknown = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"], t: "arc-en-ciel" });
  assert.deepEqual(D.decodeResult(unknown), { evt: "Noël", de: "Marie", a: ["Paul"] });
  const forged = Buffer.from(JSON.stringify({ evt: "Noël", de: "Marie", a: ["Paul"], t: 42 })).toString("base64url");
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
  const forged = Buffer.from('{"evt":"Noël","de":"Marie","a":["Paul"],"__proto__":{"polluted":1}}').toString("base64url");
  assert.deepEqual(D.decodeResult(forged), { evt: "Noël", de: "Marie", a: ["Paul"] });
  assert.equal({}.polluted, undefined, "pas de pollution de prototype");
});

test("sécurité : caractères invisibles et d'inversion de sens retirés des noms", () => {
  assert.equal(D.cleanName("Ma‮rie\u0000‏"), "Marie");
  assert.equal(D.cleanName("⁦Paul⁩​"), "Paul");
  assert.equal(D.cleanName("‮​"), "", "un nom fait seulement d'invisibles est vide");
  // Les émojis composés gardent leurs liants (U+200D).
  assert.equal(D.cleanName("Famille 👨‍👩‍👧"), "Famille 👨‍👩‍👧");
  // Un lien forgé avec des invisibles est nettoyé à l'affichage.
  const code = Buffer.from(JSON.stringify({ evt: "No‮ël", de: "Ma‎rie", a: ["Pa⁦ul"] })).toString("base64url");
  assert.deepEqual(D.decodeResult(code), { evt: "Noël", de: "Marie", a: ["Paul"] });
});

test("sécurité : un lien forgé hors des règles de l'organisateur est refusé", () => {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const ok = { evt: "Noël", de: "Marie", a: ["Paul"] };
  assert.deepEqual(D.decodeResult(enc(ok)), ok);
  const refused = {
    "se tirer soi-même": { ...ok, a: ["Marie"] },
    "soi-même, autre casse": { ...ok, a: ["marie"] },
    "doublon": { ...ok, a: ["Paul", "paul"] },
    "trop de destinataires": { ...ok, a: Array.from({ length: D.MAX_K + 1 }, (_, i) => "P" + i) },
    "événement trop long": { ...ok, evt: "x".repeat(D.MAX_EVENT_LENGTH + 1) },
    "nom trop long": { ...ok, de: "x".repeat(D.MAX_NAME_LENGTH + 1) },
    "destinataire trop long": { ...ok, a: ["x".repeat(D.MAX_NAME_LENGTH + 1)] },
    "tableau au lieu d'objet": [ok],
    "sel non textuel": { ...ok, s: 1 },
  };
  for (const [label, o] of Object.entries(refused)) assert.equal(D.decodeResult(enc(o)), null, label);
  // Lien démesuré : refusé avant même d'être décodé.
  const huge = enc({ ...ok, s: "x".repeat(10000) });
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
  assert.deepEqual(Object.keys(JSON.parse(Buffer.from(code, "base64url").toString("utf8"))), ["evt", "de", "a", "t", "m", "s"]);

  // Facultatif : absent du lien s'il est vide ou fait seulement d'espaces.
  for (const empty of ["", "   \n\n  ", undefined]) {
    const c = D.encodeResult({ ...base, m: empty });
    assert.deepEqual(Object.keys(JSON.parse(Buffer.from(c, "base64url").toString("utf8"))), ["evt", "de", "a", "t", "s"]);
  }

  // Nettoyage : invisibles retirés, retours à la ligne gardés (deux lignes vides au plus).
  assert.equal(D.cleanMessage("  Budget‮ 20 €\r\n\r\n\r\n\r\nChez   Mamie​  "), "Budget 20 €\n\nChez Mamie");
  assert.equal(D.cleanMessage("<img src=x onerror=alert(1)>"), "<img src=x onerror=alert(1)>", "texte brut, affiché tel quel");

  // Un lien forgé avec un message trop long ou non textuel est refusé.
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  assert.equal(D.decodeResult(enc({ ...base, m: "x".repeat(D.MAX_MESSAGE_LENGTH + 1) })), null);
  assert.equal(D.decodeResult(enc({ ...base, m: 42 })), null);
  assert.deepEqual(D.decodeResult(enc({ ...base, m: "x".repeat(D.MAX_MESSAGE_LENGTH) })).m.length, D.MAX_MESSAGE_LENGTH);
});

test("mot de l'organisateur : un lien typique reste court", () => {
  const code = D.encodeResult({
    evt: "Noël famille Chouette",
    de: "Marie",
    a: ["Paul", "Léa"],
    t: "nuit",
    m: "Budget 20 €, échange le 24 au soir chez Mamie. Pensez à emballer !",
  });
  const url = "https://kout95.github.io/secret-santa/tirage.html#" + code;
  assert.ok(url.length < 400, `lien de ${url.length} caractères`);
});

/* ---------------- Sauvegarde de l'organisateur ---------------- */

function sampleCodes(t = "nuit") {
  const evt = "Noël famille Chouette";
  const participants = ["Marie", "Paul", "Léa", "Hugo", "Éloïse"];
  const assignment = D.draw({ participants, k: 2, exclusions: [], noReciprocity: false });
  return participants.map((p) => D.encodeResult({ evt, de: p, a: assignment[p], t }));
}

test("sauvegarde sans mot de passe : mêmes liens, au caractère près", async () => {
  const codes = sampleCodes("jour");
  const backup = await D.createBackup(codes);
  assert.match(backup, /^[A-Za-z0-9_-]+$/);
  assert.equal(D.backupNeedsPassword(backup), false);
  const r = await D.readBackup(backup);
  assert.equal(r.status, "ok");
  assert.equal(r.evt, "Noël famille Chouette");
  assert.equal(r.t, "jour");
  assert.deepEqual(r.codes.map((c) => c.code), codes, "liens reconstruits identiques");
  assert.deepEqual(r.codes.map((c) => c.name), ["Marie", "Paul", "Léa", "Hugo", "Éloïse"]);
});

test("sauvegarde avec mot de passe : chiffrée, inutilisable sans le bon mot de passe", async () => {
  const codes = sampleCodes();
  const backup = await D.createBackup(codes, { password: "Sapin-2026 ❄" });
  assert.equal(D.backupNeedsPassword(backup), true);
  assert.deepEqual(await D.readBackup(backup), { status: "password" });
  assert.deepEqual(await D.readBackup(backup, { password: "sapin-2026 ❄" }), { status: "wrong-password" });
  const r = await D.readBackup(backup, { password: "Sapin-2026 ❄" });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.codes.map((c) => c.code), codes);
  // Rien de lisible dans la sauvegarde chiffrée.
  const raw = Buffer.from(backup, "base64url");
  for (const word of ["Marie", "Paul", "Noël", "Chouette"]) assert.ok(!raw.includes(Buffer.from(word)), word);
  // Deux sauvegardes du même tirage diffèrent (sel et IV aléatoires).
  assert.notEqual(await D.createBackup(codes, { password: "Sapin-2026 ❄" }), backup);
});

test("sauvegarde : modifiée, abîmée ou forgée, elle est refusée sans exception", async () => {
  const codes = sampleCodes();
  const sealed = await D.createBackup(codes, { password: "secret" });
  const bytes = Buffer.from(sealed, "base64url");
  bytes[bytes.length - 1] ^= 1; // un bit change dans le chiffré
  assert.equal((await D.readBackup(bytes.toString("base64url"), { password: "secret" })).status, "wrong-password");
  const header = Buffer.from(sealed, "base64url");
  header[1] = 0; // se faire passer pour une sauvegarde en clair
  assert.equal((await D.readBackup(header.toString("base64url"))).status, "invalid");

  const clear = await D.createBackup(codes);
  const pack = async (obj) => {
    const z = require("node:zlib").deflateRawSync(Buffer.from(JSON.stringify(obj)));
    return Buffer.concat([Buffer.from([1, 0]), z]).toString("base64url");
  };
  const s = D.randomSalt();
  const bad = {
    "doublon": { evt: "Noël", p: [["Marie", ["Paul"], s], ["marie", ["Paul"], s]] },
    "se tire soi-même": { evt: "Noël", p: [["Marie", ["Marie"], s]] },
    "sel absent": { evt: "Noël", p: [["Marie", ["Paul"]]] },
    "sel invalide": { evt: "Noël", p: [["Marie", ["Paul"], "court"]] },
    "événement trop long": { evt: "x".repeat(61), p: [["Marie", ["Paul"], s]] },
    "liste vide": { evt: "Noël", p: [] },
    "pas une liste": { evt: "Noël", p: "Marie" },
  };
  for (const [label, obj] of Object.entries(bad)) assert.equal((await D.readBackup(await pack(obj))).status, "invalid", label);
  // Bombe de décompression : 50 Mo de zéros compressés en quelques ko.
  const bomb = Buffer.concat([Buffer.from([1, 0]), require("node:zlib").deflateRawSync(Buffer.alloc(50 << 20))]).toString("base64url");
  assert.equal((await D.readBackup(bomb)).status, "invalid");
  for (const junk of ["", "abc", "!!!", clear.slice(0, 10), "A".repeat(D.MAX_BACKUP_LENGTH + 1), null, 42]) {
    assert.equal((await D.readBackup(junk)).status, "invalid", String(junk).slice(0, 12));
  }
});

test("sauvegarde : le mot de l'organisateur est conservé", async () => {
  const m = "Budget 20 €\nChez Mamie";
  const codes = ["Marie", "Paul", "Léa"].map((de, i, all) =>
    D.encodeResult({ evt: "Noël", de, a: [all[(i + 1) % 3]], t: "nuit", m })
  );
  const r = await D.readBackup(await D.createBackup(codes, { password: "x" }), { password: "x" });
  assert.equal(r.status, "ok");
  assert.equal(r.m, m);
  assert.deepEqual(r.codes.map((c) => c.code), codes);
  // Des liens avec des messages différents ne viennent pas du même tirage.
  const other = D.encodeResult({ evt: "Noël", de: "Hugo", a: ["Marie"], t: "nuit", m: "Autre" });
  await assert.rejects(D.createBackup([...codes, other]));
});

test("sauvegarde : refusée si les liens ne viennent pas d'un même tirage", async () => {
  const a = sampleCodes();
  const other = D.encodeResult({ evt: "Autre fête", de: "Zoé", a: ["Marie"], t: "nuit" });
  await assert.rejects(D.createBackup([...a, other]));
  await assert.rejects(D.createBackup([a[0], a[0]]));
  await assert.rejects(D.createBackup([]));
});

test("sauvegarde : un participant ne peut rien en tirer à partir de son lien", async () => {
  const codes = sampleCodes();
  const backup = await D.createBackup(codes);
  // Le lien de Marie ne contient rien de la sauvegarde, et inversement aucune des deux
  // ne se déduit de l'autre : la sauvegarde contient tous les sels, le lien un seul.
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
  const good = D.encodeResult({ evt: "Noël", de: "Marie", a: ["Paul"] });
  const bad = [
    "", "#", "%%%", "abc", "!!!!", good.slice(0, -3), good + "x",
    Buffer.from("pas du json").toString("base64url"),
    Buffer.from(JSON.stringify({ evt: "Noël", de: "Marie" })).toString("base64url"),
    Buffer.from(JSON.stringify({ evt: "Noël", de: "Marie", a: [] })).toString("base64url"),
    Buffer.from(JSON.stringify({ evt: "", de: "Marie", a: ["Paul"] })).toString("base64url"),
    Buffer.from(JSON.stringify({ evt: "Noël", de: "Marie", a: [3] })).toString("base64url"),
    Buffer.from(JSON.stringify(null)).toString("base64url"),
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
