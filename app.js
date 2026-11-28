/*
 * Sous le sapin — composants Alpine des deux pages.
 * La logique du tirage est dans draw.js (window.SousLeSapin).
 */
document.addEventListener("alpine:init", () => {
  "use strict";
  const S = window.SousLeSapin;
  const STORAGE_KEY = "sous-le-sapin:saisie:v1";
  const MAX_K = S.MAX_K;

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

  function personalLink(payload) {
    const url = new URL("tirage.html", window.location.href);
    url.search = "";
    url.hash = S.encodeResult(payload);
    return url.href;
  }

  /* ---------------- Page de l'organisateur ---------------- */

  Alpine.data("organisateur", () => ({
    evt: "",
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
    links: null, // en mémoire seulement : [{ name, url, copied, shared }]
    drawnKey: "",
    toast: "",
    _toastTimer: null,

    init() {
      const saved = loadInput();
      if (saved) Object.assign(this, saved);

      // Sauvegarde de la saisie à chaque modification.
      Alpine.effect(() => {
        saveInput({
          evt: this.evt,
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
    get currentKey() {
      return JSON.stringify([this.cleanEvt, this.ambiance, this.drawConfig()]);
    },
    get stale() {
      return !!this.links && this.drawnKey !== this.currentKey;
    },

    get evtBlocker() {
      if (!this.cleanEvt) return "Donnez un nom à l'événement.";
      if (this.evt.length > S.MAX_EVENT_LENGTH) return "Le nom de l'événement dépasse 60 caractères.";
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
      setTimeout(() => {
        try {
          const cfg = this.drawConfig();
          const evt = this.cleanEvt;
          const t = this.ambiance;
          const assignment = S.draw(cfg);
          // Le résultat ne sert qu'à fabriquer les liens : il n'est ni affiché ni stocké.
          this.links = cfg.participants.map((name) => ({
            name,
            url: personalLink({ evt, de: name, a: assignment[name], t }),
            copied: false,
            shared: false,
          }));
          this.drawnKey = this.currentKey;
          this.$nextTick(() => {
            const el = document.getElementById("resultats");
            if (el) {
              const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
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
      return `Ton tirage pour ${this.cleanEvt} 🎁`;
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
    _timer: null,

    init() {
      this.lire();
      window.addEventListener("hashchange", () => this.lire());
    },

    lire() {
      clearTimeout(this._timer);
      const hash = window.location.hash.replace(/^#/, "");
      this.vide = hash === "";
      this.data = this.vide ? null : S.decodeResult(hash);
      this.ouvert = false;
      this.revele = false;
      document.title = this.data ? `${this.data.evt} — Sous le sapin` : "Sous le sapin";
      // L'ambiance choisie par l'organisateur s'applique à l'ouverture du lien.
      if (this.data && this.data.t && window.SousLeSapinTheme) {
        window.SousLeSapinTheme.fromLink(this.data.t === "jour" ? "light" : "dark");
      }
    },

    ouvrir() {
      if (this.ouvert) return;
      this.ouvert = true;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      this._timer = setTimeout(() => {
        this.revele = true;
        this.$nextTick(() => {
          const el = document.getElementById("destinataires");
          if (el) el.focus({ preventScroll: reduce });
        });
      }, reduce ? 0 : 1250);
    },

    refermer() {
      clearTimeout(this._timer);
      this.revele = false;
      this.ouvert = false;
    },
  }));
});
