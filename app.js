/*
 * Sous le sapin — composants Alpine des deux pages.
 * La logique du tirage est dans draw.js (window.SousLeSapin).
 */
document.addEventListener("alpine:init", () => {
  "use strict";
  const S = window.SousLeSapin;
  const STORAGE_KEY = "sous-le-sapin:saisie:v1";
  // La cloche part quand le Père Noël sort du paquet (animation « sortie » : 0,6 s d'attente).
  const DELAI_CLOCHE = 600;  const MAX_K = S.MAX_K;

  /* ---------------- Stockage de la saisie (jamais du résultat) ---------------- */

  function loadInput() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || typeof d !== "object") return null;
      const participants = [];
      const keys = new Set();
      for (const p of Array.isArray(d.participants) ? d.participants : []) {
        const name = S.cleanName(p).slice(0, S.MAX_NAME_LENGTH);
        if (name && !keys.has(S.nameKey(name))) {
          keys.add(S.nameKey(name));
          participants.push(name);
        }
      }
      const exclusions = (Array.isArray(d.exclusions) ? d.exclusions : [])
        .filter((e) => e && keys.has(S.nameKey(e.de)) && keys.has(S.nameKey(e.a)) && S.nameKey(e.de) !== S.nameKey(e.a))
        .map((e) => ({ de: S.cleanName(e.de), a: S.cleanName(e.a), both: !!e.both }));
      const k = Number.isInteger(d.k) ? Math.min(Math.max(d.k, 1), MAX_K) : 1;
      return {
        evt: typeof d.evt === "string" ? d.evt.slice(0, S.MAX_EVENT_LENGTH) : "",
        msg: typeof d.msg === "string" ? d.msg.slice(0, S.MAX_MESSAGE_LENGTH) : "",
        participants,
        k,
        exclusions,
        noReciprocity: !!d.noReciprocity,
        ambiance: S.AMBIANCES.includes(d.ambiance) ? d.ambiance : S.AMBIANCES[0],
      };
    } catch (e) {
      return null;
    }
  }

  function saveInput(data) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      /* stockage plein ou bloqué : tant pis, la page marche sans */
    }
  }

  /* ---------------- Presse-papiers et partage ---------------- */

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      /* on tente la méthode de secours */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  /*
   * Les codes vont dans un paramètre d'URL, pas après un # : certaines messageries
   * (Messenger) coupent les liens au #.
   */

  /** Lien personnel d'un participant : tirage.html?c=<code>. */
  function linkUrl(code) {
    const url = new URL("tirage.html", window.location.href);
    url.search = "?c=" + code;
    url.hash = "";
    return url.href;
  }

  /** Lien organisateur : la page d'accueil, avec la sauvegarde dans ?orga=. */
  function orgaUrl(backup) {
    const url = new URL("index.html", window.location.href);
    url.search = "?orga=" + backup;
    url.hash = "";
    return url.href;
  }

  /**
   * Fait défiler la page jusqu'à `el`, plus doucement que le « smooth » du navigateur
   * (accélération puis freinage, sur une durée qui grandit avec la distance).
   * Par défaut, `el` arrive en haut de l'écran ; avec `{ proche: true }`, la page ne bouge que
   * si `el` dépasse de l'écran, et juste assez pour le montrer en entier.
   * S'arrête dès que la personne fait défiler elle-même.
   */
  function defilerVers(el, { proche = false } = {}) {
    const marge = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const depart = window.scrollY;
    const rect = el.getBoundingClientRect();
    let haut = rect.top - marge;
    if (proche) {
      const bas = rect.bottom + 16 - window.innerHeight;
      if (haut >= 0 && bas <= 0) return;
      if (haut >= 0) haut = Math.min(haut, bas); // en dessous : remonter le bas, sans perdre le haut
    }
    const cible = Math.min(max, Math.max(0, depart + haut));
    const distance = cible - depart;
    if (Math.abs(distance) < 2) return;
    const duree = Math.min(1400, 600 + Math.abs(distance) * 0.4);
    const adoucir = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const evenements = ["wheel", "touchstart", "keydown", "mousedown"];
    let arrete = false;
    const arreter = () => {
      arrete = true;
      evenements.forEach((e) => window.removeEventListener(e, arreter));
    };
    evenements.forEach((e) => window.addEventListener(e, arreter, { passive: true }));
    let debut = null;
    const pas = (now) => {
      if (arrete) return;
      if (debut === null) debut = now;
      const t = Math.min(1, (now - debut) / duree);
      window.scrollTo(0, depart + distance * adoucir(t));
      if (t < 1) requestAnimationFrame(pas);
      else arreter();
    };
    requestAnimationFrame(pas);
  }

  function downloadText(filename, text) {
    const blob = new Blob(["﻿" + text], { type: "text/plain;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  function slug(text) {
    return (
      text
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "tirage"
    );
  }

  /* ---------------- Page de l'organisateur ---------------- */

  Alpine.data("organisateur", () => ({
    evt: "",
    msg: "", // le mot de l'organisateur, facultatif
    maxMsg: S.MAX_MESSAGE_LENGTH,
    participants: [],
    k: 1,
    exclusions: [],
    noReciprocity: false,
    ambiance: S.AMBIANCES[0], // « nuit » par défaut
    maxK: MAX_K,

    newName: "",
    nameError: "",
    evtTouched: false,
    exDe: "",
    exA: "",
    exBoth: true,
    exError: "",

    check: { ok: false, status: "invalid", message: "Ajoutez au moins 2 participants." },
    checking: false,
    drawing: false,
    drawError: "",
    links: null, // en mémoire seulement : [{ name, code, url, copied, shared }]
    seed: null, // germe des sels des liens, en mémoire seulement : il ne sert qu'à la sauvegarde
    linksEvt: "", // nom de l'événement des liens affichés (tirage ou sauvegarde)
    linksMsg: "", // et le mot de l'organisateur qu'ils portent
    drawnKey: "",
    toast: "",
    _toastTimer: null,

    // Sauvegarde de l'organisateur (lien organisateur ou fichier).
    mode: "organisation", // ou « recuperation » quand la page s'ouvre avec un lien organisateur
    backupPassword: "",
    backupBusy: false,
    backupSaved: false,
    backupError: "",
    recovery: { state: "", raw: "", password: "", error: "", busy: false },

    init() {
      const saved = loadInput();
      if (saved) Object.assign(this, saved);

      this.lireLienOrga();

      // Les liens ne survivent pas au rechargement : on prévient tant qu'aucune
      // sauvegarde n'a été gardée.
      window.addEventListener("beforeunload", (e) => {
        if (this.mode === "organisation" && this.links && !this.stale && !this.backupSaved) {
          e.preventDefault();
          e.returnValue = "";
        }
      });

      // Sauvegarde de la saisie à chaque modification.
      Alpine.effect(() => {
        saveInput({
          evt: this.evt,
          msg: this.msg,
          participants: this.participants.slice(),
          k: this.k,
          exclusions: this.exclusions.map((e) => ({ de: e.de, a: e.a, both: e.both })),
          noReciprocity: this.noReciprocity,
          ambiance: this.ambiance,
        });
      });

      // Vérification de faisabilité à chaque modification des règles.
      let timer = null;
      Alpine.effect(() => {
        const cfg = this.drawConfig();
        clearTimeout(timer);
        if (!cfg.noReciprocity) {
          this.check = S.checkFeasibility(cfg);
          this.checking = false;
          return;
        }
        // La recherche avec retour arrière peut prendre du temps : on attend la fin de la saisie.
        this.checking = true;
        timer = setTimeout(() => {
          this.check = S.checkFeasibility(cfg, { timeLimitMs: 1000 });
          this.checking = false;
        }, 250);
      });
    },

    /* ----- Configuration ----- */

    drawConfig() {
      return {
        participants: this.participants.slice(),
        k: this.k,
        exclusions: this.exclusions.map((e) => ({ de: e.de, a: e.a, both: e.both })),
        noReciprocity: this.noReciprocity,
      };
    },

    get cleanEvt() {
      return S.cleanName(this.evt);
    },
    get evtValid() {
      return this.cleanEvt.length > 0 && this.evt.length <= S.MAX_EVENT_LENGTH;
    },
    get cleanMsg() {
      return S.cleanMessage(this.msg);
    },
    get currentKey() {
      return JSON.stringify([this.cleanEvt, this.cleanMsg, this.ambiance, this.drawConfig()]);
    },
    get stale() {
      if (this.mode === "recuperation") return false;
      return !!this.links && this.drawnKey !== this.currentKey;
    },

    get evtBlocker() {
      if (!this.cleanEvt) return "Donnez un nom à l'événement.";
      if (this.evt.length > S.MAX_EVENT_LENGTH) return "Le nom de l'événement dépasse 60 caractères.";
      if (this.cleanMsg.length > S.MAX_MESSAGE_LENGTH) {
        return `Le mot pour les participants dépasse ${S.MAX_MESSAGE_LENGTH} caractères.`;
      }
      return "";
    },
    /** Raison qui empêche le tirage, en une phrase, ou "". */
    get blocker() {
      if (this.evtBlocker) return this.evtBlocker;
      if (!this.checking && !this.check.ok) return this.check.message;
      return "";
    },
    get canDraw() {
      return !this.drawing && !this.checking && !this.blocker;
    },
    get statusText() {
      if (this.evtBlocker) return this.evtBlocker;
      if (this.checking) return "Vérification de la configuration…";
      if (this.blocker) return this.blocker;
      const n = this.participants.length;
      return `Tout est prêt : ${n} participants, ${this.k} ${this.k > 1 ? "tirages" : "tirage"} chacun.`;
    },
    get statusClass() {
      if (this.evtBlocker) return "etat-attente";
      if (this.checking) return "etat-attente";
      if (!this.blocker) return "etat-ok";
      // Saisie incomplète : ton neutre ; règle impossible : ton d'alerte.
      return this.check.status === "invalid" ? "etat-attente" : "etat-erreur";
    },

    /* ----- Participants ----- */

    ajouterParticipant() {
      const name = S.cleanName(this.newName);
      if (!name) {
        this.nameError = "Écrivez un nom avant de l'ajouter.";
        return;
      }
      if (name.length > S.MAX_NAME_LENGTH) {
        this.nameError = `Un nom fait au plus ${S.MAX_NAME_LENGTH} caractères.`;
        return;
      }
      const key = S.nameKey(name);
      const twin = this.participants.find((p) => S.nameKey(p) === key);
      if (twin) {
        this.nameError = `« ${twin} » est déjà dans la liste.`;
        return;
      }
      this.participants.push(name);
      this.newName = "";
      this.nameError = "";
    },

    retirerParticipant(name) {
      this.participants = this.participants.filter((p) => p !== name);
      this.exclusions = this.exclusions.filter((e) => e.de !== name && e.a !== name);
      if (this.exDe === name) this.exDe = "";
      if (this.exA === name) this.exA = "";
    },

    changerK(delta) {
      this.k = Math.min(MAX_K, Math.max(1, this.k + delta));
    },

    /* ----- Exclusions ----- */

    libelleExclusion(ex) {
      return ex.both ? `${ex.de} et ${ex.a} ne se tirent pas` : `${ex.de} ne tire pas ${ex.a}`;
    },

    ajouterExclusion() {
      const de = this.exDe, a = this.exA, both = !!this.exBoth;
      if (!de || !a) {
        this.exError = "Choisissez les deux personnes.";
        return;
      }
      if (de === a) {
        this.exError = "Choisissez deux personnes différentes.";
        return;
      }
      const forbids = (x, y) =>
        this.exclusions.some((e) => (e.de === x && e.a === y) || (e.both && e.de === y && e.a === x));
      if (forbids(de, a) && (!both || forbids(a, de))) {
        this.exError = "Cette exclusion existe déjà.";
        return;
      }
      // La nouvelle exclusion remplace celles qu'elle englobe.
      this.exclusions = this.exclusions.filter((e) => {
        const samePair = (e.de === de && e.a === a) || (e.de === a && e.a === de);
        if (!samePair) return true;
        if (both) return false;
        return !(e.de === de && e.a === a);
      });
      this.exclusions.push({ de, a, both });
      this.exDe = "";
      this.exA = "";
      this.exError = "";
    },

    retirerExclusion(i) {
      this.exclusions.splice(i, 1);
    },

    /* ----- Tirage ----- */

    lancer() {
      this.evtTouched = true;
      if (!this.canDraw) return;
      if (this.links && !this.stale) {
        const ok = window.confirm(
          "Refaire le tirage ? Il faudra renvoyer les nouveaux liens à tout le monde : les anciens liens restent lisibles, prévenez chacun de ne garder que le nouveau."
        );
        if (!ok) return;
      }
      this.drawing = true;
      this.drawError = "";
      // Laisse le navigateur afficher « Tirage en cours… » avant le calcul.
      setTimeout(async () => {
        try {
          const cfg = this.drawConfig();
          const evt = this.cleanEvt;
          const t = this.ambiance;
          const m = this.cleanMsg;
          const assignment = S.draw(cfg);
          // Le résultat ne sert qu'à fabriquer les liens : il n'est ni affiché ni stocké.
          // Le germe, dont sont dérivés les sels des liens, ne sert qu'à la sauvegarde.
          const { seed, codes } = await S.encodeDraw(
            { evt, t, m },
            cfg.participants.map((name) => ({ de: name, a: assignment[name] }))
          );
          this.seed = seed;
          this.links = codes.map(({ name, code }) => ({ name, code, url: linkUrl(code), copied: false, shared: false }));
          this.linksEvt = evt;
          this.linksMsg = m;
          this.drawnKey = this.currentKey;
          this.backupSaved = false;
          this.backupError = "";
          this.$nextTick(() => {
            const el = document.getElementById("resultats");
            if (el) {
              const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              if (reduce) el.scrollIntoView({ block: "start" });
              else defilerVers(el);
              el.focus({ preventScroll: true });
            }
          });
        } catch (e) {
          this.drawError = e && e.message ? e.message : "Le tirage a échoué. Réessayez.";
        } finally {
          this.drawing = false;
        }
      }, 40);
    },

    shareText() {
      return `Ton tirage pour ${this.linksEvt} 🎁`;
    },

    /* ----- Sauvegarde de l'organisateur ----- */

    async fabriquerLienOrga() {
      const backup = await S.createBackup(
        this.links.map((l) => l.code),
        { password: this.backupPassword, seed: this.seed }
      );
      return orgaUrl(backup);
    },

    async copierLienOrga() {
      if (this.backupBusy || !this.links) return;
      this.backupBusy = true;
      this.backupError = "";
      try {
        const url = await this.fabriquerLienOrga();
        if (await copyText(url)) {
          this.backupSaved = true;
          this.notifier("Lien organisateur copié. Gardez-le pour vous.");
        } else {
          window.prompt("Copiez le lien organisateur :", url);
          this.backupSaved = true;
        }
      } catch (e) {
        this.backupError = e && e.message ? e.message : "La sauvegarde a échoué.";
      } finally {
        this.backupBusy = false;
      }
    },

    async telechargerSauvegarde() {
      if (this.backupBusy || !this.links) return;
      this.backupBusy = true;
      this.backupError = "";
      try {
        const url = await this.fabriquerLienOrga();
        const protege = !!this.backupPassword;
        const date = new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
        const lignes = [
          "Sous le sapin — sauvegarde de l'organisateur",
          `Événement : ${this.linksEvt}`,
          `Créée le ${date}`,
          ...(this.linksMsg ? ["", "Mot pour les participants :", this.linksMsg] : []),
          "",
          protege
            ? "Le lien organisateur est protégé par un mot de passe : sans lui, il est inutilisable."
            : "Attention : ce fichier permet de voir tous les tirages. Gardez-le pour vous.",
          "",
          "Lien organisateur (rouvre la liste avec les boutons Copier et Partager) :",
          url,
          "",
        ];
        if (protege) {
          // Avec mot de passe, les liens en clair n'ont rien à faire dans le fichier.
          lignes.push("Participants : " + this.links.map((l) => l.name).join(", "));
        } else {
          lignes.push("Liens des participants (à n'envoyer qu'à la personne concernée) :");
          for (const l of this.links) lignes.push(`${l.name} : ${l.url}`);
        }
        downloadText(`sous-le-sapin-${slug(this.linksEvt)}-sauvegarde.txt`, lignes.join("\n") + "\n");
        this.backupSaved = true;
        this.notifier("Sauvegarde téléchargée. Gardez-la pour vous.");
      } catch (e) {
        this.backupError = e && e.message ? e.message : "La sauvegarde a échoué.";
      } finally {
        this.backupBusy = false;
      }
    },

    /**
     * Lien organisateur : on retire aussitôt la sauvegarde de la barre d'adresse
     * (partage d'écran, regard par-dessus l'épaule), puis on la relit.
     */
    lireLienOrga() {
      const orga = new URLSearchParams(window.location.search).get("orga");
      if (orga === null) return;
      history.replaceState(null, "", window.location.pathname);
      this.mode = "recuperation";
      this.links = null;
      this.recovery = { state: "", raw: orga, password: "", error: "", busy: false };
      this.ouvrirSauvegarde();
    },

    async ouvrirSauvegarde() {
      const r = this.recovery;
      r.error = "";
      const needs = S.backupNeedsPassword(r.raw);
      if (needs === null) {
        r.state = "invalid";
        return;
      }
      r.busy = true;
      r.state = needs ? "password" : "loading";
      // Sans mot de passe encore saisi, readBackup vérifie seulement que la sauvegarde est entière.
      const result = await S.readBackup(r.raw, { password: r.password });
      r.busy = false;
      if (result.status === "ok") {
        this.seed = result.seed;
        this.links = result.codes.map(({ name, code }) => ({ name, code, url: linkUrl(code), copied: false, shared: false }));
        this.linksEvt = result.evt;
        this.linksMsg = result.m;
        this.backupSaved = true; // la sauvegarde existe déjà : rien à perdre au rechargement
        r.password = "";
        r.state = "ok";
      } else if (result.status === "wrong-password") {
        r.state = "password";
        r.error = "Mot de passe incorrect.";
      } else if (result.status === "password") {
        r.state = "password";
      } else if (result.status === "truncated") {
        r.state = "truncated";
      } else {
        r.state = "invalid";
      }
    },

    quitterRecuperation() {
      this.mode = "organisation";
      this.seed = null;
      this.links = null;
      this.linksEvt = "";
      this.linksMsg = "";
      this.recovery = { state: "", raw: "", password: "", error: "", busy: false };
    },

    async copier(item) {
      if (await copyText(item.url)) {
        item.copied = true;
        this.notifier(`Lien de ${item.name} copié.`);
      } else {
        window.prompt(`Copiez le lien de ${item.name} :`, item.url);
      }
    },

    async partager(item) {
      const text = this.shareText();
      if (navigator.share) {
        try {
          await navigator.share({ title: text, text, url: item.url });
          item.shared = true;
          return;
        } catch (e) {
          if (e && e.name === "AbortError") return; // partage annulé par l'utilisateur
        }
      }
      // Pas de partage natif : on copie le message complet.
      if (await copyText(`${text}\n${item.url}`)) {
        item.shared = true;
        this.notifier("Message copié : collez-le dans votre messagerie.");
      } else {
        window.prompt(`Copiez le message pour ${item.name} :`, `${text} ${item.url}`);
      }
    },

    notifier(message) {
      this.toast = message;
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => (this.toast = ""), 2600);
    },
  }));

  /* ---------------- Page d'un participant ---------------- */

  Alpine.data("revelation", () => ({
    data: null,
    vide: false,
    ouvert: false,
    revele: false,
    cache: false, // tirage masqué pour montrer la page ; survit à « Refermer », pas à un autre lien
    _timer: null,
    _timerCloche: null,

    init() {
      this.lire();
    },

    lire() {
      clearTimeout(this._timer);
      this.couperSon();
      const code = new URLSearchParams(window.location.search).get("c") || "";
      this.vide = code === "";
      this.data = this.vide ? null : S.decodeResult(code);
      this.ouvert = false;
      this.revele = false;
      this.cache = false;
      document.title = this.data ? `${this.data.evt} — Sous le sapin` : "Sous le sapin";
      // L'ambiance choisie par l'organisateur s'applique à l'ouverture du lien.
      if (this.data && this.data.t && window.SousLeSapinTheme) {
        window.SousLeSapinTheme.fromLink(this.data.t === "jour" ? "light" : "dark");
      }
    },

    /** Joue un son depuis le début ; un refus du navigateur n'est pas une erreur. */
    jouer(audio) {
      if (!audio) return;
      try {
        audio.currentTime = 0;
        const p = audio.play();
        if (p && p.catch) p.catch(() => {});
      } catch (e) {
        /* audio indisponible : la page marche sans */
      }
    },

    couperSon() {
      clearTimeout(this._timerCloche);
      for (const a of [this.$refs.sonPapier, this.$refs.sonCloche]) if (a) a.pause();
    },

    ouvrir() {
      if (this.ouvert) return;
      this.ouvert = true;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.jouer(this.$refs.sonPapier);
      this._timerCloche = setTimeout(() => this.jouer(this.$refs.sonCloche), reduce ? 0 : DELAI_CLOCHE);
      this._timer = setTimeout(() => {
        this.revele = true;
        this.$nextTick(() => {
          const el = document.getElementById("destinataires");
          if (!el) return;
          el.focus({ preventScroll: true });
          if (!reduce) defilerVers(el, { proche: true });
        });
      }, reduce ? 0 : 1250);
    },

    refermer() {
      clearTimeout(this._timer);
      this.couperSon();
      this.revele = false;
      this.ouvert = false;
    },
  }));
});
