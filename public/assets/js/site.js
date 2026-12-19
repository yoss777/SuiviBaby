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

  /* ---------- Vidéo du haut de page ----------
     Filmée dans l'app. Chargée seulement quand elle est visible ; avec
     « réduire les animations » ou l'économie de données, l'image d'attente
     reste seule (aucun téléchargement). */
  let heroVideo = $("#hero-video video");
  if (heroVideo) {
    let pauseBtn = $("#demo-toggle");
    let conn = navigator.connection || {};
    let staticOnly = function () { return reduceMotion || conn.saveData === true; };
    let loaded = false;
    let visible = false;
    let userPaused = false;
    let load = function () {
      if (loaded) return;
      loaded = true;
      heroVideo.src = heroVideo.getAttribute("data-src");
    };
    let failed = false;
    let sync = function () {
      if (staticOnly() || failed) { heroVideo.pause(); if (pauseBtn) pauseBtn.hidden = true; return; }
      if (pauseBtn) pauseBtn.hidden = false;
      if (visible && !userPaused && !document.hidden) {
        load();
        if (!heroVideo.paused) return;
        let p = heroVideo.play();
        // Lecture refusée (mode économie d'énergie…) : l'image d'attente reste et
        // le bouton propose « Lire la vidéo » (voir setLabel).
        if (p && p.catch) p.catch(function () {});
      } else {
        heroVideo.pause();
      }
    };
    // Le libellé suit l'état réel de la vidéo, pas seulement le dernier clic :
    // il dit l'action suivante, d'où pas d'aria-pressed en plus (double sens).
    let setLabel = function () {
      if (pauseBtn) pauseBtn.textContent = heroVideo.paused ? "Lire la vidéo" : "Mettre la vidéo en pause";
    };
    heroVideo.addEventListener("play", setLabel);
    heroVideo.addEventListener("pause", setLabel);
    // Fichier introuvable ou illisible : l'image d'attente reste, sans bouton inutile.
    heroVideo.addEventListener("error", function () { failed = true; sync(); });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        sync();
      }, { rootMargin: "200px 0px" }).observe(heroVideo);
    } else {
      visible = true;
      sync();
    }
    document.addEventListener("visibilitychange", sync);
    if (pauseBtn) {
      pauseBtn.addEventListener("click", function () {
        // Mise en pause par l'utilisateur : elle tient au défilement et au
        // changement d'onglet, jusqu'au prochain clic.
        userPaused = !heroVideo.paused;
        sync();
      });
    }
    onReduceMotion(sync);
  }

  /* ---------- Année du copyright ---------- */
  $$("[data-year]").forEach(function (el) { el.textContent = String(new Date().getFullYear()); });
})();
