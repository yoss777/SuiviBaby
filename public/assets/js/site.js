/* SuiviBaby — interactions du site. Vanilla JS, aucune dépendance, aucun traceur. */
(function () {
  "use strict";

  let root = document.documentElement;
  let motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduceMotion = motionQuery.matches;
  // Suit le réglage système en direct : chaque bloc animé s'abonne via onReduceMotion().
  let motionHandlers = [];
  let onReduceMotion = function (fn) { motionHandlers.push(fn); };
  let handleMotionChange = function (e) {
    reduceMotion = e.matches;
    motionHandlers.forEach(function (fn) { fn(reduceMotion); });
  };
  if (motionQuery.addEventListener) motionQuery.addEventListener("change", handleMotionChange);
  else if (motionQuery.addListener) motionQuery.addListener(handleMotionChange);
  let $ = function (sel, ctx) { return (ctx || document).querySelector(sel); };
  let $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); };

  /* ---------- Thème clair / sombre ---------- */
  $$(".theme-toggle").forEach(function (btn) {
    let sync = function () {
      let dark = root.getAttribute("data-theme") === "dark";
      btn.setAttribute("aria-pressed", String(dark));
    };
    sync();
    btn.addEventListener("click", function () {
      let next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("sb-theme", next); } catch (e) { /* ignore */ }
      sync();
    });
  });

  /* ---------- En-tête : ombre au scroll ---------- */
  let header = $(".header");
  if (header) {
    let onScroll = function () { header.classList.toggle("is-scrolled", window.scrollY > 8); };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ---------- Menu mobile ---------- */
  let menuBtn = $(".menu-toggle");
  let nav = $("#site-nav");
  if (menuBtn && nav) {
    let setOpen = function (open) {
      // Libellé fixe (« Menu ») : seul aria-expanded porte l'état ouvert / fermé.
      menuBtn.setAttribute("aria-expanded", String(open));
      nav.classList.toggle("is-open", open);
    };
    menuBtn.addEventListener("click", function () {
      setOpen(menuBtn.getAttribute("aria-expanded") !== "true");
    });
    nav.addEventListener("click", function (e) { if (e.target.closest("a")) setOpen(false); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && nav.classList.contains("is-open")) { setOpen(false); menuBtn.focus(); }
    });
  }

  /* ---------- Store adapté à l'appareil ---------- */
  let ua = navigator.userAgent || "";
  let isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let isAndroid = /Android/i.test(ua);
  let platform = isIOS ? "ios" : isAndroid ? "android" : null;
  if (platform) {
    $$(".stores").forEach(function (group) {
      let match = $('.store[data-platform="' + platform + '"]', group);
      if (match) { match.classList.add("is-suggested"); group.insertBefore(match, group.firstElementChild); }
    });
    $$("[data-store-cta]").forEach(function (cta) {
      let target = $('.store[data-platform="' + platform + '"]');
      if (target) {
        cta.href = target.href; cta.target = "_blank"; cta.rel = "noopener";
        // Comme les badges des stores : prévenir l'ouverture d'une nouvelle fenêtre.
        if (!$(".sr-only", cta)) {
          let hint = document.createElement("span");
          hint.className = "sr-only";
          hint.textContent = " (nouvelle fenêtre)";
          cta.appendChild(hint);
        }
      }
    });
  }

  /* ---------- Apparition au scroll ---------- */
  let revealEls = $$(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    let io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { entry.target.classList.add("is-visible"); io.unobserve(entry.target); }
      });
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.12 });
    revealEls.forEach(function (el) { io.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("is-visible"); });
  }
  onReduceMotion(function (reduced) {
    if (reduced) revealEls.forEach(function (el) { el.classList.add("is-visible"); });
  });

  /* ---------- Lien de navigation actif (scrollspy) ---------- */
  function scrollSpy(links) {
    if (!links.length || !("IntersectionObserver" in window)) return;
    let byId = {};
    links.forEach(function (a) {
      let id = decodeURIComponent(a.hash.slice(1));
      let target = id && document.getElementById(id);
      if (target) byId[id] = a;
    });
    let spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        let link = byId[entry.target.id];
        if (!link || !entry.isIntersecting) return;
        links.forEach(function (l) { l.removeAttribute("aria-current"); });
        link.setAttribute("aria-current", "true");
      });
    }, { rootMargin: "-40% 0px -55% 0px" });
    Object.keys(byId).forEach(function (id) { spy.observe(document.getElementById(id)); });
  }
  scrollSpy($$('#site-nav a[href^="#"]'));
  scrollSpy($$('.doc__toc a[href^="#"]'));

  /* ---------- Filtre des types d'événements ---------- */
  let tabs = $$(".types-tabs .tab");
  let types = $$(".types .type");
  let typesStatus = $("#types-status");
  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      let cat = tab.getAttribute("data-filter");
      tabs.forEach(function (t) { t.setAttribute("aria-pressed", String(t === tab)); });
      let count = 0;
      types.forEach(function (el) {
        let on = cat === "all" || el.getAttribute("data-cat") === cat;
        el.classList.toggle("is-dim", !on);
        // Les types estompés sortent de l'arbre d'accessibilité : le lecteur d'écran
        // parcourt exactement la liste annoncée ci-dessous.
        if (on) { el.removeAttribute("aria-hidden"); count++; }
        else el.setAttribute("aria-hidden", "true");
      });
      if (typesStatus) {
        typesStatus.textContent = cat === "all"
          ? "Les " + count + " types sont affichés."
          : count + " types affichés sur " + types.length + " : " + tab.textContent.trim() + ".";
      }
    });
  });

  /* ---------- Tarifs mensuel / annuel ---------- */
  let billingBtns = $$(".billing button");
  billingBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      let period = btn.getAttribute("data-period");
      billingBtns.forEach(function (b) { b.setAttribute("aria-pressed", String(b === btn)); });
      $$("[data-price-monthly]").forEach(function (el) {
        el.textContent = el.getAttribute("data-price-" + period);
      });
      $$("[data-unit]").forEach(function (el) { el.textContent = period === "annual" ? "/an" : "/mois"; });
      $$("[data-sub-monthly]").forEach(function (el) {
        el.textContent = el.getAttribute("data-sub-" + period);
      });
      // Une seule annonce complète (prix, unité, conditions) pour les lecteurs d'écran.
      let price = $("[data-price-monthly]");
      let sub = $("[data-sub-monthly]");
      let status = $("[data-billing-status]");
      if (status && price && sub) {
        status.textContent = "Premium " + (period === "annual" ? "annuel" : "mensuel") + " : " +
          price.getAttribute("data-price-" + period) + (period === "annual" ? " par an, " : " par mois, ") +
          sub.getAttribute("data-sub-" + period) + ".";
      }
    });
  });

  /* ---------- Démo animée du téléphone (hero) ----------
     Reproduit l'app (écran d'accueil, barre vocale, fenêtre « Confirmer
     l'ajout ») avec ses libellés et formats réels : rien n'est inventé. */
  let demo = $("#live-demo");
  if (demo) {
    let SPRITE = "/assets/img/app-icons.svg#";
    let timeline = $(".tl", demo);
    let vbar = $(".vbar", demo);
    let vTitle = $('[data-vbar="title"]', demo);
    let vSub = $('[data-vbar="sub"]', demo);
    let dlg = $(".dlg", demo);
    let dlgTitle = $(".dlg__title", demo);
    let dlgSub = $(".dlg__sub", demo);
    let dlgCells = $(".dlg__cells", demo);
    let okBtn = $(".dbtn--ok", demo);
    let sumFood = $('[data-sum="food"]', demo);
    let sumFoodAgo = $('[data-sum="food-ago"]', demo);
    let sumCare = $('[data-sum="care"]', demo);
    let sumCareAgo = $('[data-sum="care-ago"]', demo);
    let say = $(".demo-say");
    let sayText = say ? $("[data-say]", say) : null;
    let dateEl = $("[data-demo-date]", demo);

    // Date du jour au format de l'app : « Vendredi 18 Décembre ».
    if (dateEl) {
      let d = new Date();
      let cap = function (w) { return w.charAt(0).toUpperCase() + w.slice(1); };
      let wd = d.toLocaleDateString("fr-FR", { weekday: "long" });
      let mo = d.toLocaleDateString("fr-FR", { month: "long" });
      dateEl.textContent = cap(wd) + " " + d.getDate() + " " + cap(mo);
    }

    // Icônes et couleurs : EVENT_CONFIG et itemColors de l'app.
    let TYPES = {
      biberon: { icon: "mci-baby-bottle", color: "#E8785A", title: "Biberon" },
      miction: { icon: "fa6-water", color: "#5BA4A4", title: "Miction" },
      tetee: { icon: "fa6-person-breastfeeding", color: "#D66B8F", title: "Tétée" },
      temperature: { icon: "fa6-temperature-half", color: "#E85A5A", title: "Température" },
      // Sommeil : couleur de EVENT_CONFIG.sommeil, icône lune pour une nuit.
      nuit: { icon: "fa6-moon", color: "#7C6BA4", title: "Nuit de sommeil" }
    };
    // Détails au format du journal (buildEventDetails) et de la fenêtre (voiceSummary).
    let script = [
      { say: "Biberon de 150 ml à 6 h 40", type: "biberon", at: "06:40", when: "À 6h40", details: "150 ml", meal: 150 },
      { say: "Un pipi dans la couche", type: "miction", at: "07:05", when: "Maintenant", diaper: true, change: true },
      { say: "Tétée gauche 12 minutes", type: "tetee", at: "09:30", when: "Maintenant", details: "G 12 min", meal: 0 },
      { say: "Température 37,8", type: "temperature", at: "11:15", when: "Maintenant", details: "37.8°C" }
    ];
    let seed = { type: "nuit", at: "21:10 ↓ 06:20", details: "9h10 · lit" };
    let IDLE_TITLE = "Maintenez pour parler";
    let IDLE_SUB = "« Biberon de 150 ml à 6 h 40 »";

    let meals = 0, ml = 0, changes = 0, idx = 0;
    // Événement en cours (dictée ou fenêtre ouverte) : repris au même point après une pause.
    let busy = false;
    let timers = [];
    let running = false;
    let later = function (fn, ms) { timers.push(setTimeout(fn, ms)); };

    let SVG_NS = "http://www.w3.org/2000/svg";
    let icon = function (name, color) {
      let svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("class", "ic");
      svg.setAttribute("aria-hidden", "true");
      if (color) svg.style.color = color;
      let use = document.createElementNS(SVG_NS, "use");
      use.setAttribute("href", SPRITE + "i-" + name);
      svg.appendChild(use);
      return svg;
    };
    let el = function (tag, cls, text) {
      let e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };

    let row = function (ev, isNew) {
      let t = TYPES[ev.type];
      let li = el("li", isNew ? "is-new" : "");
      let time = el("time");
      ev.at.split(" ↓ ").forEach(function (part, i) {
        if (i) time.appendChild(document.createElement("br")), time.appendChild(document.createTextNode("↓")), time.appendChild(document.createElement("br"));
        time.appendChild(document.createTextNode(part));
      });
      let dot = el("i", "tl__dot"); dot.style.background = t.color;
      let card = el("div", "tl__card");
      let title = el("div", "tl__title");
      title.appendChild(icon(t.icon, t.color));
      title.appendChild(el("b", "", t.title));
      card.appendChild(title);
      if (ev.details) card.appendChild(el("span", "", ev.details));
      li.appendChild(time); li.appendChild(dot); li.appendChild(card);
      return li;
    };

    let cell = function (ev) {
      let t = TYPES[ev.type];
      let c = el("div", "cell");
      let r = el("div", "cell__row");
      r.appendChild(icon(t.icon, t.color));
      r.appendChild(el("b", "", t.title));
      r.appendChild(el("span", "cell__time", ev.when));
      c.appendChild(r);
      if (ev.details) c.appendChild(el("span", "cell__details", ev.details));
      if (ev.diaper) {
        c.appendChild(el("p", "cell__q", "Dans une couche ?"));
        let chips = el("div", "chips");
        chips.appendChild(el("span", "", "Sans couche"));
        chips.appendChild(el("span", "is-on", "Avec couche"));
        c.appendChild(chips);
      }
      return c;
    };

    let setBar = function (title, sub, rec) {
      vTitle.textContent = title;
      vSub.textContent = sub;
      vbar.classList.toggle("is-rec", !!rec);
    };
    let setSay = function (text, typing) {
      if (!say) return;
      sayText.textContent = text;
      say.classList.toggle("is-typing", !!typing);
    };
    // « il y a » comme formatTimeSince : l'heure de la démo est celle du
    // dernier événement ajouté.
    let toMin = function (hhmm) { let p = hhmm.split(":"); return +p[0] * 60 + +p[1]; };
    let since = function (from, now) {
      if (from === null) return null;
      let d = now - from;
      if (d <= 0) return "à l'instant";
      let h = Math.floor(d / 60), m = d % 60;
      return "il y a " + (h === 0 ? m + "\u00a0min" : m === 0 ? h + "\u00a0h" : h + "\u00a0h\u00a0" + String(m).padStart(2, "0"));
    };
    let lastMeal = null, lastChange = null;
    let renderSums = function (now) {
      sumFood.textContent = meals + " repas" + (ml > 0 ? " · " + ml + "\u00a0ml biberon" : "");
      sumFoodAgo.textContent = since(lastMeal, now) || "";
      sumCare.textContent = changes + " change" + (changes > 1 ? "s" : "");
      sumCareAgo.textContent = since(lastChange, now) || "";
    };

    let reset = function () {
      timeline.textContent = "";
      timeline.appendChild(row(seed, false));
      meals = 0; ml = 0; changes = 0; idx = 0; busy = false; lastMeal = null; lastChange = null;
      renderSums(toMin("06:20"));
      dlg.classList.remove("is-open");
      okBtn.classList.remove("is-press");
      setBar(IDLE_TITLE, IDLE_SUB, false);
      setSay("Vous dites : « " + script[0].say + " »", false);
    };

    let addEvent = function (ev) {
      $$(".is-new", timeline).forEach(function (e) { e.classList.remove("is-new"); });
      timeline.insertBefore(row(ev, true), timeline.firstChild);
      while (timeline.children.length > 3) timeline.removeChild(timeline.lastChild);
      let now = toMin(ev.at);
      if (ev.meal !== undefined) { meals += 1; ml += ev.meal; lastMeal = now; }
      if (ev.change) { changes += 1; lastChange = now; }
      renderSums(now);
    };

    // Comme dans l'app : on parle (micro rouge), analyse, fenêtre de
    // confirmation, « Confirmer », puis l'événement rejoint la liste.
    let next = function () {
      if (!running) return;
      if (idx >= script.length) { later(function () { reset(); next(); }, 2600); return; }
      let ev = script[idx++];
      busy = true;
      let n = 0;
      let secs = 0;
      setBar("Je vous écoute… 0:00", "Relâchez pour envoyer", true);
      let tick = setInterval(function () {
        if (!running) return clearInterval(tick);
        secs += 1;
        vTitle.textContent = "Je vous écoute… 0:0" + Math.min(secs, 9);
      }, 1000);
      timers.push(tick);
      let type = function () {
        if (!running) return;
        n++;
        setSay("Vous dites : « " + ev.say.slice(0, n) + (n >= ev.say.length ? " »" : ""), n < ev.say.length);
        if (n < ev.say.length) { later(type, 45 + Math.random() * 35); return; }
        later(function () {
          clearInterval(tick);
          setBar("Je réfléchis…", "Transcription et analyse", false);
          later(function () {
            setBar("Vérifiez la proposition", "Rien n'est enregistré sans votre accord", false);
            dlgTitle.textContent = "Confirmer l'ajout";
            dlgSub.textContent = "Vérifiez avant d'enregistrer";
            dlgCells.textContent = "";
            dlgCells.appendChild(cell(ev));
            dlg.classList.add("is-open");
            later(function () {
              okBtn.classList.add("is-press");
              later(function () {
                okBtn.classList.remove("is-press");
                dlg.classList.remove("is-open");
                addEvent(ev);
                busy = false;
                setBar(IDLE_TITLE, IDLE_SUB, false);
                let following = script[idx];
                later(function () { if (following) setSay("Vous dites : « " + following.say + " »", false); }, 900);
                later(next, 1700);
              }, 220);
            }, 2200);
          }, 900);
        }, 400);
      };
      later(type, 500);
    };

    let start = function () {
      if (running) return;
      running = true;
      // Reprise après une pause : la fenêtre éventuellement ouverte se referme.
      dlg.classList.remove("is-open");
      okBtn.classList.remove("is-press");
      setBar(IDLE_TITLE, IDLE_SUB, false);
      next();
    };
    let stop = function () {
      running = false;
      if (busy) { idx = Math.max(0, idx - 1); busy = false; }
      timers.forEach(function (t) { clearTimeout(t); clearInterval(t); });
      timers = [];
      // En pause : barre au repos et fenêtre fermée, comme dans l'app.
      dlg.classList.remove("is-open");
      setBar(IDLE_TITLE, IDLE_SUB, false);
      if (say) say.classList.remove("is-typing");
    };
    reset();
    let pauseBtn = $("#demo-toggle");
    let heroVisual = demo.closest(".hero__visual");
    // Pas d'animation : état final statique et lisible (fenêtre de confirmation ouverte).
    let showStatic = function () {
      stop();
      reset();
      script.slice(0, 3).forEach(addEvent);
      $$(".is-new", timeline).forEach(function (e) { e.classList.remove("is-new"); });
      let last = script[3];
      setBar("Vérifiez la proposition", "Rien n'est enregistré sans votre accord", false);
      dlgCells.textContent = "";
      dlgCells.appendChild(cell(last));
      dlg.classList.add("is-open");
      setSay("Vous dites : « " + last.say + " »", false);
      if (pauseBtn) pauseBtn.hidden = true;
    };
    if (reduceMotion) {
      showStatic();
    } else {
      // La démo tourne seulement si elle est visible, l'onglet actif et non mise en pause.
      let visible = true;
      let userPaused = false;
      let sync = function () {
        if (visible && !userPaused && !document.hidden) start(); else stop();
      };
      if ("IntersectionObserver" in window) {
        new IntersectionObserver(function (entries) {
          visible = entries[0].isIntersecting;
          sync();
        }).observe(demo);
      } else { sync(); }
      document.addEventListener("visibilitychange", sync);
      if (pauseBtn) {
        pauseBtn.addEventListener("click", function () {
          userPaused = !userPaused;
          // Le libellé change selon l'action : pas d'aria-pressed en plus (double sens).
          pauseBtn.textContent = userPaused ? "Reprendre la démo" : "Mettre la démo en pause";
          // Fige aussi les cartes flottantes (animation CSS « bob »).
          if (heroVisual) heroVisual.classList.toggle("is-paused", userPaused);
          sync();
        });
      }
      // Réduction des animations activée en cours de visite : la démo s'arrête définitivement.
      onReduceMotion(function (reduced) {
        if (reduced) { userPaused = true; showStatic(); }
      });
    }
  }

  /* ---------- Année du copyright ---------- */
  $$("[data-year]").forEach(function (el) { el.textContent = String(new Date().getFullYear()); });
})();
