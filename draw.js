/*
 * Sous le sapin — logique du tirage.
 * Utilisable dans le navigateur (window.SousLeSapin) et dans Node (require).
 * Aucune dépendance.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.SousLeSapin = api;
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MAX_EVENT_LENGTH = 60;
  const MAX_NAME_LENGTH = 40;
  const MAX_K = 10;
  const MAX_MESSAGE_LENGTH = 400; // le mot de l'organisateur, recopié dans chaque lien
  const MAX_LINK_LENGTH = 4096; // partie après le # ; un vrai lien en fait quelques centaines
  const AMBIANCES = ["nuit", "jour"]; // la première est l'ambiance par défaut

  /* ------------------------------------------------------------------ */
  /* Noms                                                                */
  /* ------------------------------------------------------------------ */

  /**
   * Retire les caractères de contrôle, invisibles et d'inversion de sens (qui
   * permettraient d'afficher un nom pour un autre), puis normalise les espaces.
   * Les liants des émojis composés (U+200C, U+200D) sont conservés.
   */
  const INVISIBLE = /[\u0000-\u001f\u007f-\u009f­؜᠎​‎‏‪-‮⁠-⁤⁦-⁯﻿￹-￻]/g;

  function cleanName(s) {
    return String(s == null ? "" : s)
      .normalize("NFC")
      .replace(INVISIBLE, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Le mot de l'organisateur : même nettoyage que les noms, ligne par ligne.
   * Les retours à la ligne sont gardés (deux lignes vides de suite au plus).
   */
  function cleanMessage(s) {
    return String(s == null ? "" : s)
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map(cleanName)
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  /** Clé de comparaison : deux noms qui ne diffèrent que par la casse sont des doublons. */
  function nameKey(s) {
    return cleanName(s).toLocaleLowerCase("fr");
  }

  /** « Paul », « Paul et Léa », « Paul, Léa et Max ». */
  function joinNames(names) {
    if (names.length <= 1) return names.join("");
    return names.slice(0, -1).join(", ") + " et " + names[names.length - 1];
  }

  function plural(n, one, many) {
    return n + " " + (n > 1 ? many : one);
  }

  /* ------------------------------------------------------------------ */
  /* Préparation : graphe des destinataires autorisés                    */
  /* ------------------------------------------------------------------ */

  /**
   * config = { participants: string[], k: number,
   *            exclusions: [{ de, a, both }], noReciprocity: boolean }
   * Retourne allowed[i] = tableau booléen des destinataires autorisés pour i.
   */
  function buildAllowed(config) {
    const names = config.participants;
    const n = names.length;
    const index = new Map(names.map((name, i) => [nameKey(name), i]));
    const allowed = [];
    for (let i = 0; i < n; i++) {
      allowed.push(names.map((_, j) => j !== i));
    }
    for (const ex of config.exclusions || []) {
      const a = index.get(nameKey(ex.de));
      const b = index.get(nameKey(ex.a));
      if (a === undefined || b === undefined) continue;
      allowed[a][b] = false;
      if (ex.both) allowed[b][a] = false;
    }
    return allowed;
  }

  /* ------------------------------------------------------------------ */
  /* Flot maximal (Edmonds-Karp) — contrôle exact sans non-réciprocité   */
  /* ------------------------------------------------------------------ */

  /**
   * Source -> offreur i (capacité k), offreur i -> destinataire j autorisé (1),
   * destinataire j -> puits (k). Retourne { flow, reachableGivers }.
   */
  function maxFlow(allowed, k) {
    const n = allowed.length;
    const S = 0, T = 2 * n + 1, V = 2 * n + 2;
    const giver = (i) => 1 + i;
    const recv = (j) => 1 + n + j;
    const cap = Array.from({ length: V }, () => new Array(V).fill(0));
    const adj = Array.from({ length: V }, () => []);
    const link = (u, v, c) => {
      if (cap[u][v] === 0 && cap[v][u] === 0) {
        adj[u].push(v);
        adj[v].push(u);
      }
      cap[u][v] += c;
    };
    for (let i = 0; i < n; i++) {
      link(S, giver(i), k);
      link(recv(i), T, k);
      for (let j = 0; j < n; j++) if (allowed[i][j]) link(giver(i), recv(j), 1);
    }

    let flow = 0;
    const bfs = () => {
      const prev = new Array(V).fill(-1);
      prev[S] = S;
      const queue = [S];
      for (let h = 0; h < queue.length; h++) {
        const u = queue[h];
        for (const v of adj[u]) {
          if (prev[v] === -1 && cap[u][v] > 0) {
            prev[v] = u;
            queue.push(v);
          }
        }
      }
      return prev;
    };
    for (;;) {
      const prev = bfs();
      if (prev[T] === -1) {
        const reachableGivers = [];
        for (let i = 0; i < n; i++) if (prev[giver(i)] !== -1) reachableGivers.push(i);
        return { flow, reachableGivers };
      }
      let push = Infinity;
      for (let v = T; v !== S; v = prev[v]) push = Math.min(push, cap[prev[v]][v]);
      for (let v = T; v !== S; v = prev[v]) {
        cap[prev[v]][v] -= push;
        cap[v][prev[v]] += push;
      }
      flow += push;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Recherche avec retour arrière                                       */
  /* ------------------------------------------------------------------ */

  function shuffled(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /**
   * Cherche une affectation : chaque offreur choisit k destinataires.
   * Choisit toujours l'offreur le plus contraint (le moins de marge), avec
   * vérification en avant sur les offreurs et les destinataires.
   * Pour ne pas explorer deux fois le même ensemble, chaque offreur prend
   * ses destinataires dans l'ordre (aléatoire) de sa propre liste.
   *
   * Retourne { status: "found", out } | { status: "exhausted" } | { status: "timeout" }
   * | { status: "budget" } (opts.maxNodes atteint).
   */
  function search(allowed, k, noReciprocity, opts) {
    const n = allowed.length;
    const rng = opts.rng || null;
    const deadline = opts.deadline;
    const maxNodes = opts.maxNodes || Infinity;

    // Ordre de préférence des destinataires, propre à chaque offreur.
    const order = [];
    const rank = [];
    for (let i = 0; i < n; i++) {
      const base = [];
      for (let j = 0; j < n; j++) if (allowed[i][j]) base.push(j);
      const o = rng ? shuffled(base, rng) : base;
      order.push(o);
      const r = new Array(n).fill(-1);
      o.forEach((j, pos) => (r[j] = pos));
      rank.push(r);
    }
    // Ordre de départage des offreurs à égalité.
    const giverTie = rng ? shuffled([...Array(n).keys()], rng) : [...Array(n).keys()];

    const chosen = Array.from({ length: n }, () => new Array(n).fill(false));
    const out = Array.from({ length: n }, () => []);
    const lastRank = new Array(n).fill(-1);
    const inCount = new Array(n).fill(0);
    let nodes = 0;
    let timedOut = false;
    let budgetHit = false;

    const canGive = (i, j) =>
      inCount[j] < k &&
      !chosen[i][j] &&
      rank[i][j] > lastRank[i] &&
      !(noReciprocity && chosen[j][i]);

    function step() {
      if ((nodes++ & 511) === 0 && Date.now() > deadline) {
        timedOut = true;
        return false;
      }
      if (nodes > maxNodes) {
        budgetHit = true;
        return false;
      }
      // Choix de l'offreur le plus contraint + vérification en avant.
      let best = -1, bestSlack = Infinity;
      const possibleGivers = new Array(n).fill(0);
      for (const i of giverTie) {
        const need = k - out[i].length;
        if (need === 0) continue;
        let count = 0;
        for (const j of order[i]) {
          if (canGive(i, j)) {
            count++;
            possibleGivers[j]++;
          }
        }
        const slack = count - need;
        if (slack < 0) return false;
        if (slack < bestSlack) {
          bestSlack = slack;
          best = i;
        }
      }
      if (best === -1) return true; // tout le monde a ses k destinataires
      for (let j = 0; j < n; j++) {
        if (k - inCount[j] > possibleGivers[j]) return false;
      }

      const i = best;
      const saved = lastRank[i];
      for (const j of order[i]) {
        if (!canGive(i, j)) continue;
        chosen[i][j] = true;
        out[i].push(j);
        inCount[j]++;
        lastRank[i] = rank[i][j];
        if (step()) return true;
        lastRank[i] = saved;
        inCount[j]--;
        out[i].pop();
        chosen[i][j] = false;
        if (timedOut || budgetHit) return false;
      }
      return false;
    }

    const ok = step();
    if (ok) return { status: "found", out: out.map((o) => o.slice()) };
    return { status: timedOut ? "timeout" : budgetHit ? "budget" : "exhausted" };
  }

  /**
   * Recherche avec redémarrages : chaque essai repart d'un ordre mélangé, avec un
   * budget de nœuds qui double. Un essai malchanceux s'enlise, un nouvel ordre repart
   * ailleurs. Un essai qui explore tout sans trouver prouve l'impossibilité, quel que
   * soit l'ordre choisi.
   */
  function solve(allowed, k, noReciprocity, opts) {
    const rng = opts.rng;
    const deadline = opts.deadline;
    let budget = 2000;
    for (;;) {
      const r = search(allowed, k, noReciprocity, { rng, deadline, maxNodes: budget });
      if (r.status !== "budget") return r;
      if (Date.now() > deadline) return { status: "timeout" };
      budget *= 2;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Faisabilité                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Retourne { ok, status, message } avec status parmi
   * "ok" | "invalid" | "impossible" | "probably-impossible".
   */
  function checkFeasibility(config, opts) {
    opts = opts || {};
    const names = config.participants.map(cleanName);
    const n = names.length;
    const k = config.k;
    const tirages = plural(k, "tirage", "tirages");

    const fail = (status, message) => ({ ok: false, status, message });

    if (!Number.isInteger(k) || k < 1) {
      return fail("invalid", "Le nombre de tirages doit être un nombre entier d'au moins 1.");
    }
    if (n < 2) {
      return fail("invalid", "Ajoute au moins 2 participants.");
    }
    if (k > n - 1) {
      return fail(
        "impossible",
        `Avec ${tirages}, il faut au moins ${k + 1} participants (vous êtes ${n}).`
      );
    }
    if (config.noReciprocity && n < 2 * k + 1) {
      return fail(
        "impossible",
        `Sans réciprocité, avec ${tirages}, il faut au moins ${2 * k + 1} participants (vous êtes ${n}).`
      );
    }

    const allowed = buildAllowed(config);

    for (let i = 0; i < n; i++) {
      const outDeg = allowed[i].filter(Boolean).length;
      if (outDeg < k) {
        return fail(
          "impossible",
          outDeg === 0
            ? `${names[i]} n'a aucun destinataire possible.`
            : `Avec ${tirages}, ${names[i]} n'a que ${plural(outDeg, "destinataire possible", "destinataires possibles")}.`
        );
      }
    }
    for (let j = 0; j < n; j++) {
      let inDeg = 0;
      for (let i = 0; i < n; i++) if (allowed[i][j]) inDeg++;
      if (inDeg < k) {
        return fail(
          "impossible",
          inDeg === 0
            ? `Personne ne peut tirer ${names[j]}.`
            : `Avec ${tirages}, ${names[j]} ne peut être tiré·e que par ${plural(inDeg, "personne", "personnes")}.`
        );
      }
    }
    if (config.noReciprocity) {
      // Sans réciprocité, ceux à qui i offre et ceux qui offrent à i sont 2k personnes distinctes.
      for (let i = 0; i < n; i++) {
        let linked = 0;
        for (let j = 0; j < n; j++) if (allowed[i][j] || allowed[j][i]) linked++;
        if (linked < 2 * k) {
          return fail(
            "impossible",
            `Sans réciprocité, ${names[i]} doit être relié·e à ${2 * k} personnes différentes mais n'en a que ${linked} possibles.`
          );
        }
      }
    }

    const { flow, reachableGivers } = maxFlow(allowed, k);
    if (flow < n * k) {
      const who = reachableGivers.map((i) => names[i]);
      return fail(
        "impossible",
        who.length > 0 && who.length < n
          ? `Trop d'exclusions : impossible de répartir les cadeaux de ${joinNames(who)}.`
          : `Trop d'exclusions : impossible que chacun offre ${k} cadeau${k > 1 ? "x" : ""} et en reçoive autant.`
      );
    }

    if (!config.noReciprocity) return { ok: true, status: "ok", message: "" };

    const timeLimitMs = opts.timeLimitMs != null ? opts.timeLimitMs : 1000;
    const result = solve(allowed, k, true, {
      rng: opts.rng || cryptoRandom,
      deadline: Date.now() + timeLimitMs,
    });
    if (result.status === "found") return { ok: true, status: "ok", message: "" };
    if (result.status === "exhausted") {
      return fail(
        "impossible",
        "Sans réciprocité, aucune répartition ne respecte toutes les exclusions."
      );
    }
    return fail(
      "probably-impossible",
      "Sans réciprocité, aucune répartition trouvée à temps : la configuration est probablement impossible."
    );
  }

  /* ------------------------------------------------------------------ */
  /* Vérification d'un résultat                                          */
  /* ------------------------------------------------------------------ */

  /**
   * assignment : { [offreur]: [destinataires] }
   * Retourne la liste des règles enfreintes (vide si tout va bien).
   */
  function validateAssignment(config, assignment) {
    const errors = [];
    const names = config.participants.map(cleanName);
    const k = config.k;
    const keys = new Set(names.map(nameKey));
    const allowed = buildAllowed(config);
    const idx = new Map(names.map((nm, i) => [nameKey(nm), i]));
    const received = new Map(names.map((nm) => [nameKey(nm), 0]));
    const gives = new Map();

    const givers = Object.keys(assignment);
    if (givers.length !== names.length) errors.push("Tout le monde n'a pas de tirage.");

    for (const giver of givers) {
      const gk = nameKey(giver);
      if (!keys.has(gk)) {
        errors.push(`${giver} ne fait pas partie des participants.`);
        continue;
      }
      const list = assignment[giver];
      if (!Array.isArray(list) || list.length !== k) {
        errors.push(`${giver} n'a pas exactement ${k} destinataire(s).`);
        continue;
      }
      const seen = new Set();
      for (const r of list) {
        const rk = nameKey(r);
        if (!keys.has(rk)) errors.push(`${r} ne fait pas partie des participants.`);
        else if (rk === gk) errors.push(`${giver} se tire soi-même.`);
        else if (seen.has(rk)) errors.push(`${giver} tire deux fois ${r}.`);
        else if (!allowed[idx.get(gk)][idx.get(rk)]) errors.push(`${giver} tire ${r} malgré une exclusion.`);
        seen.add(rk);
        if (received.has(rk)) received.set(rk, received.get(rk) + 1);
      }
      gives.set(gk, seen);
    }
    for (const nm of names) {
      if (received.get(nameKey(nm)) !== k) errors.push(`${nm} ne reçoit pas exactement ${k} cadeau(x).`);
    }
    if (config.noReciprocity) {
      for (const [gk, set] of gives) {
        for (const rk of set) {
          if (rk > gk && gives.get(rk) && gives.get(rk).has(gk)) {
            errors.push(`Réciprocité entre ${names[idx.get(gk)]} et ${names[idx.get(rk)]}.`);
          }
        }
      }
    }
    return errors;
  }

  /* ------------------------------------------------------------------ */
  /* Tirage                                                              */
  /* ------------------------------------------------------------------ */

  function cryptoRandom() {
    const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
    if (!c || typeof c.getRandomValues !== "function") {
      throw new Error("Ce navigateur ne fournit pas de générateur aléatoire sûr.");
    }
    const buf = new Uint32Array(1);
    c.getRandomValues(buf);
    return buf[0] / 4294967296;
  }

  /**
   * Lance le tirage. Retourne { [offreur]: [destinataires] }.
   * Lève une erreur si la configuration est impossible ou si rien n'est trouvé à temps.
   */
  function draw(config, opts) {
    opts = opts || {};
    const rng = opts.rng || cryptoRandom;
    const feas = checkFeasibility(config, { timeLimitMs: opts.checkTimeLimitMs });
    if (!feas.ok) throw new Error(feas.message);

    const names = config.participants.map(cleanName);
    const allowed = buildAllowed(config);
    const deadline = Date.now() + (opts.timeLimitMs != null ? opts.timeLimitMs : 5000);
    const result = solve(allowed, config.k, !!config.noReciprocity, { rng, deadline });

    if (result.status === "found") {
      // Objet sans prototype : un participant nommé « __proto__ » ou « constructor »
      // devient une clé comme une autre.
      const assignment = Object.create(null);
      result.out.forEach((list, i) => {
        // Ordre d'affichage mélangé : il ne trahit pas l'ordre de recherche.
        assignment[names[i]] = shuffled(list, rng).map((j) => names[j]);
      });
      const errors = validateAssignment(config, assignment);
      if (errors.length) throw new Error("Tirage incohérent : " + errors.join(" "));
      return assignment;
    }
    if (result.status === "exhausted") {
      throw new Error("Aucune répartition ne respecte toutes les règles.");
    }
    throw new Error("Le tirage n'a pas abouti à temps. Réessayez ou assouplissez les exclusions.");
  }

  /* ------------------------------------------------------------------ */
  /* Liens personnels : base64url d'un JSON UTF-8                        */
  /* ------------------------------------------------------------------ */

  function bytesToBase64Url(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64UrlToBytes(str) {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "===".slice((b64.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  /** 128 bits aléatoires, en base64url (22 caractères). */
  function randomSalt() {
    const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
    if (!c || typeof c.getRandomValues !== "function") {
      throw new Error("Ce navigateur ne fournit pas de générateur aléatoire sûr.");
    }
    return bytesToBase64Url(c.getRandomValues(new Uint8Array(16)));
  }

  /*
   * Chaque lien porte un sel de 128 bits (champ "s") : connaître le format ne permet pas
   * de reconstruire le lien de quelqu'un d'autre, même en essayant tous les destinataires
   * possibles. Au tirage, ces sels sont dérivés d'un germe aléatoire (deriveSalt), pour que
   * la sauvegarde de l'organisateur n'ait à garder que le germe.
   *
   * Format d'un lien (binaire), en base64url :
   *   octet 0 : version (1)
   *   octet 1 : ambiance (0 = aucune, 1 = nuit, 2 = jour)
   *   octet 2 : nombre de destinataires
   *   octets 3 à 18 : sel (16 octets)
   *   puis, en UTF-8 : événement, offreur, destinataires et mot de l'organisateur, séparés
   *   par un octet nul (que le nettoyage des noms et du mot retire toujours)
   *   2 derniers octets : empreinte de tout ce qui précède (un lien coupé en route est refusé)
   */
  const SALT_RE = /^[A-Za-z0-9_-]{22}$/;
  const LINK_VERSION = 1;

  /** { evt, de, a, t?, m?, s? } -> chaîne base64url. */
  function encodeResult(result) {
    const a = (Array.isArray(result.a) ? result.a : []).map(cleanName);
    const text = [cleanName(result.evt), cleanName(result.de), ...a, cleanMessage(result.m)].join("\0");
    // Le sel n'est fourni que pour reconstruire à l'identique un lien sauvegardé, ou parce qu'il
    // est dérivé du germe du tirage.
    const s = typeof result.s === "string" && SALT_RE.test(result.s) ? result.s : randomSalt();
    const head = Uint8Array.of(LINK_VERSION, AMBIANCES.indexOf(result.t) + 1, a.length);
    return bytesToBase64Url(withChecksum(concat([head, base64UrlToBytes(s), new TextEncoder().encode(text)]), LINK_CHECK));
  }

  /**
   * Chaîne base64url -> { evt, de, a } (plus t, l'ambiance, et m, le mot de
   * l'organisateur, si le lien en porte), ou null si le lien est abîmé.
   * Une ambiance inconnue est ignorée.
   */
  function decodeResult(str) {
    const parts = parseLink(str);
    if (!parts) return null;
    const { s, ...result } = parts;
    return result;
  }

  /** Comme decodeResult, avec en plus le sel s (pour la sauvegarde de l'organisateur). */
  function parseLink(str) {
    try {
      if (typeof str !== "string") return null;
      str = str.replace(/^#/, "").trim();
      if (!str || str.length > MAX_LINK_LENGTH || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
      const body = stripChecksum(base64UrlToBytes(str), LINK_CHECK);
      if (!body || body.length < 19 || body[0] !== LINK_VERSION) return null;
      const k = body[2];
      const parts = new TextDecoder("utf-8", { fatal: true }).decode(body.subarray(19)).split("\0");
      if (parts.length !== k + 3) return null;
      return checkLink({
        evt: parts[0],
        de: parts[1],
        a: parts.slice(2, k + 2),
        t: AMBIANCES[body[1] - 1],
        m: parts[k + 2],
        s: bytesToBase64Url(body.subarray(3, 19)),
      });
    } catch (e) {
      return null;
    }
  }

  /**
   * Mêmes règles que la page de l'organisateur : un lien qui ne les respecte pas n'a pas
   * pu être produit par elle.
   */
  function checkLink(fields) {
    const text = (v, max) => {
      if (typeof v !== "string") return null;
      const c = cleanName(v);
      return c && c.length <= max ? c : null;
    };
    const evt = text(fields.evt, MAX_EVENT_LENGTH);
    const de = text(fields.de, MAX_NAME_LENGTH);
    if (!evt || !de || !Array.isArray(fields.a)) return null;
    if (fields.a.length === 0 || fields.a.length > MAX_K) return null;
    const a = fields.a.map((x) => text(x, MAX_NAME_LENGTH));
    if (a.some((x) => !x)) return null;
    const keys = new Set(a.map(nameKey));
    if (keys.size !== a.length || keys.has(nameKey(de))) return null; // doublon ou soi-même
    const out = { evt, de, a };
    if (AMBIANCES.includes(fields.t)) out.t = fields.t;
    if (fields.m !== undefined) {
      const m = cleanMessage(fields.m);
      if (m.length > MAX_MESSAGE_LENGTH) return null;
      if (m) out.m = m;
    }
    if (typeof fields.s === "string" && SALT_RE.test(fields.s)) out.s = fields.s;
    return out;
  }

  /*
   * Empreinte de 2 octets (FNV-1a), ajoutée à la fin des liens et des sauvegardes : un lien
   * coupé ou modifié en route (messagerie, SMS) est reconnu comme tel. Ce n'est pas une
   * signature. Le point de départ diffère entre liens et sauvegardes, pour qu'on ne les
   * confonde pas.
   */
  const LINK_CHECK = 0x811c9dc5;
  const BACKUP_CHECK = 0x050c5d1f;

  function checksum(bytes, start) {
    let h = start;
    for (let i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return Uint8Array.of((h >>> 8) & 0xff, h & 0xff);
  }

  function withChecksum(bytes, start) {
    return concat([bytes, checksum(bytes, start)]);
  }

  /** Les octets sans l'empreinte, ou null si elle ne correspond pas. */
  function stripChecksum(bytes, start) {
    if (bytes.length < 3) return null;
    const body = bytes.subarray(0, bytes.length - 2);
    const c = checksum(body, start);
    return c[0] === bytes[bytes.length - 2] && c[1] === bytes[bytes.length - 1] ? body : null;
  }

  /**
   * Sel du lien de `de`, dérivé du germe du tirage (16 octets aléatoires, en base64url)
   * par HMAC-SHA-256. Depuis son propre sel, un participant ne peut retrouver ni le germe
   * ni le sel d'un autre.
   */
  async function deriveSalt(seed, de) {
    if (typeof seed !== "string" || !SALT_RE.test(seed)) throw new Error("Germe invalide.");
    const subtle = webCrypto().subtle;
    const key = await subtle.importKey("raw", base64UrlToBytes(seed), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = await subtle.sign("HMAC", key, new TextEncoder().encode("sous-le-sapin:sel:" + nameKey(de)));
    return bytesToBase64Url(new Uint8Array(mac).subarray(0, 16));
  }

  /**
   * Les liens d'un tirage : un germe aléatoire, dont est dérivé le sel de chaque lien.
   * common : { evt, t, m } ; results : [{ de, a }].
   * Retourne { seed, codes: [{ name, code }] } ; le germe sert à la sauvegarde.
   */
  async function encodeDraw(common, results) {
    const seed = randomSalt();
    const codes = await Promise.all(
      results.map(async ({ de, a }) => ({
        name: de,
        code: encodeResult({ evt: common.evt, t: common.t, m: common.m, de, a, s: await deriveSalt(seed, de) }),
      }))
    );
    return { seed, codes };
  }

  /* ------------------------------------------------------------------ */
  /* Sauvegarde de l'organisateur                                        */
  /* ------------------------------------------------------------------ */
  /*
   * Les liens disparaissent quand la page de l'organisateur est rechargée. La
   * sauvegarde (lien organisateur ou fichier) permet de retrouver exactement les
   * mêmes liens, sel compris, pour renvoyer celui qu'un participant a perdu.
   *
   * Format, en base64url :
   *   octet 0 : version (1)
   *   octet 1 : 0 = sans mot de passe, 1 = chiffrée
   *   sans mot de passe : JSON compressé (deflate)
   *   chiffrée : sel PBKDF2 (16 octets), IV (12 octets), puis le JSON compressé
   *              chiffré en AES-256-GCM avec une clé dérivée du mot de passe
   *              (PBKDF2-SHA-256, 600 000 itérations). Les deux premiers octets
   *              sont authentifiés avec le reste.
   *   2 derniers octets : empreinte de tout ce qui précède. Une sauvegarde coupée en
   *              route est signalée comme telle, avant même le mot de passe, au lieu de
   *              passer pour un mauvais mot de passe.
   * JSON : { evt, t, m, g, p: [[de, [a…]], …] }, g étant le germe dont sont dérivés les
   *   sels des liens (deriveSalt) : la sauvegarde n'a pas à garder chaque sel.
   *
   * Rien ne relie la sauvegarde aux liens des participants : un participant ne peut
   * ni la deviner ni la reconstruire à partir du sien.
   */

  const BACKUP_VERSION = 1;
  const PBKDF2_ITERATIONS = 600000;
  const MAX_BACKUP_LENGTH = 300000; // caractères base64url
  const MAX_BACKUP_JSON = 1 << 20; // octets une fois décompressé (contre les bombes de décompression)
  const MAX_PARTICIPANTS = 500;

  function webCrypto() {
    const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
    if (!c || !c.subtle) throw new Error("Chiffrement indisponible : ouvrez le site en HTTPS.");
    return c;
  }

  async function streamBytes(stream, limit) {
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel();
        throw new Error("sauvegarde trop volumineuse");
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }

  const deflate = (bytes) =>
    streamBytes(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw")), Infinity);
  const inflate = (bytes) =>
    streamBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")), MAX_BACKUP_JSON);

  async function deriveKey(password, salt) {
    const subtle = webCrypto().subtle;
    const base = await subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, [
      "deriveKey",
    ]);
    return subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  /**
   * codes : les codes de tous les liens d'un même tirage ; seed : le germe dont sont
   * dérivés leurs sels (encodeDraw). Retourne la sauvegarde (chaîne base64url).
   * Mot de passe facultatif.
   */
  async function createBackup(codes, opts) {
    const password = (opts && opts.password) || "";
    const seed = opts && opts.seed;
    if (!Array.isArray(codes) || codes.length === 0 || codes.length > MAX_PARTICIPANTS) {
      throw new Error("Rien à sauvegarder.");
    }
    const parts = codes.map(parseLink);
    if (parts.some((p) => !p || !p.s)) throw new Error("Un des liens est invalide.");
    const { evt, t, m } = parts[0];
    if (parts.some((p) => p.evt !== evt || p.t !== t || p.m !== m)) {
      throw new Error("Les liens ne viennent pas du même tirage.");
    }
    if (new Set(parts.map((p) => nameKey(p.de))).size !== parts.length) throw new Error("Participant en double.");
    if (typeof seed !== "string" || !SALT_RE.test(seed)) throw new Error("Germe du tirage manquant.");
    const salts = await Promise.all(parts.map((p) => deriveSalt(seed, p.de)));
    if (salts.some((s, i) => s !== parts[i].s)) throw new Error("Les liens ne viennent pas de ce tirage.");

    const json = JSON.stringify({ evt, t, m, g: seed, p: parts.map((p) => [p.de, p.a]) });
    const packed = await deflate(new TextEncoder().encode(json));
    let bytes;
    if (!password) {
      bytes = concat([Uint8Array.of(BACKUP_VERSION, 0), packed]);
    } else {
      const header = Uint8Array.of(BACKUP_VERSION, 1);
      const c = webCrypto();
      const salt = c.getRandomValues(new Uint8Array(16));
      const iv = c.getRandomValues(new Uint8Array(12));
      const key = await deriveKey(password, salt);
      const sealed = new Uint8Array(await c.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header }, key, packed));
      bytes = concat([header, salt, iv, sealed]);
    }
    return bytesToBase64Url(withChecksum(bytes, BACKUP_CHECK));
  }

  function concat(arrays) {
    const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
    let off = 0;
    for (const a of arrays) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  }

  /**
   * Les octets d'une sauvegarde. Coupée en route, elle peut finir par un caractère base64
   * orphelin : on l'ignore, et l'empreinte signale ensuite la coupure.
   */
  function backupBytes(str) {
    return base64UrlToBytes(str.length % 4 === 1 ? str.slice(0, -1) : str);
  }

  /** La sauvegarde demande-t-elle un mot de passe ? null si elle est illisible. */
  function backupNeedsPassword(str) {
    try {
      if (typeof str !== "string" || !str || str.length > MAX_BACKUP_LENGTH || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
      const bytes = backupBytes(str);
      if (bytes.length < 3 || bytes[0] !== BACKUP_VERSION || bytes[1] > 1) return null;
      return bytes[1] === 1;
    } catch (e) {
      return null;
    }
  }

  /**
   * Relit une sauvegarde. Ne lève jamais d'exception. Retourne :
   *   { status: "ok", evt, t, m, seed, codes: [{ name, code }] }  (liens identiques aux originaux)
   *   { status: "truncated" }       sauvegarde coupée ou modifiée en route (vu avant le mot de passe)
   *   { status: "password" }        mot de passe nécessaire
   *   { status: "wrong-password" }  mot de passe faux (ou chiffré modifié)
   *   { status: "invalid" }         sauvegarde abîmée ou forgée
   */
  async function readBackup(str, opts) {
    const password = (opts && opts.password) || "";
    const needs = backupNeedsPassword(str);
    if (needs === null) return { status: "invalid" };
    let packed;
    try {
      const raw = backupBytes(str);
      const bytes = stripChecksum(raw, BACKUP_CHECK);
      // Un lien de participant collé à la place n'est pas une sauvegarde coupée.
      if (!bytes) return { status: stripChecksum(raw, LINK_CHECK) ? "invalid" : "truncated" };
      if (needs && !password) return { status: "password" };
      if (!needs) {
        packed = bytes.subarray(2);
      } else {
        if (bytes.length < 2 + 16 + 12 + 16) return { status: "invalid" };
        const salt = bytes.subarray(2, 18);
        const iv = bytes.subarray(18, 30);
        const key = await deriveKey(password, salt);
        try {
          packed = new Uint8Array(
            await webCrypto().subtle.decrypt({ name: "AES-GCM", iv, additionalData: bytes.subarray(0, 2) }, key, bytes.subarray(30))
          );
        } catch (e) {
          return { status: "wrong-password" };
        }
      }
      const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await inflate(packed)));
      if (!data || typeof data !== "object" || !Array.isArray(data.p)) return { status: "invalid" };
      if (data.p.length === 0 || data.p.length > MAX_PARTICIPANTS) return { status: "invalid" };
      const t = AMBIANCES.includes(data.t) ? data.t : undefined;
      if (typeof data.evt !== "string") return { status: "invalid" };
      if (data.m !== undefined && typeof data.m !== "string") return { status: "invalid" };
      if (typeof data.g !== "string" || !SALT_RE.test(data.g)) return { status: "invalid" };
      const m = data.m;
      const seen = new Set();
      const codes = [];
      for (const entry of data.p) {
        if (!Array.isArray(entry) || entry.length !== 2) return { status: "invalid" };
        const [de, a] = entry;
        if (typeof de !== "string" || !Array.isArray(a) || a.some((x) => typeof x !== "string")) return { status: "invalid" };
        const code = encodeResult({ evt: data.evt, de, a, t, m, s: await deriveSalt(data.g, de) });
        // Chaque lien reconstruit doit passer les mêmes contrôles qu'un lien reçu.
        const check = parseLink(code);
        if (!check || seen.has(nameKey(check.de))) return { status: "invalid" };
        seen.add(nameKey(check.de));
        codes.push({ name: check.de, code });
      }
      const first = parseLink(codes[0].code);
      return { status: "ok", evt: first.evt, t, m: first.m || "", seed: data.g, codes };
    } catch (e) {
      return { status: "invalid" };
    }
  }

  return {
    MAX_EVENT_LENGTH,
    MAX_NAME_LENGTH,
    MAX_K,
    MAX_LINK_LENGTH,
    MAX_MESSAGE_LENGTH,
    AMBIANCES,
    cleanName,
    cleanMessage,
    nameKey,
    joinNames,
    buildAllowed,
    maxFlow,
    search,
    checkFeasibility,
    validateAssignment,
    draw,
    randomSalt,
    deriveSalt,
    encodeResult,
    encodeDraw,
    decodeResult,
    parseLink,
    createBackup,
    readBackup,
    backupNeedsPassword,
    PBKDF2_ITERATIONS,
    MAX_BACKUP_LENGTH,
  };
});
