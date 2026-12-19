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

  /* ---------- Inclinaison du téléphone du haut de page ----------
     Ordinateur seulement (souris), jamais avec « réduire les animations ».
     4° au plus, lissé à chaque image, puis arrêté dès que l'angle est atteint ;
     revenu droit, le téléphone perd sa transformation (vidéo nette au repos). */
  let tiltEl = $(".phone--tilt");
  let tiltZone = $(".hero");
  let finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
  if (tiltEl && tiltZone) {
    let MAX = 4;
    let target = { x: 0, y: 0 };
    let cur = { x: 0, y: 0 };
    let raf = 0;
    let last = 0;
    let center = null; // centre du téléphone au repos, en coordonnées de page
    let measure = function () {
      let r = tiltEl.getBoundingClientRect();
      center = { x: r.left + r.width / 2 + window.scrollX, y: r.top + r.height / 2 + window.scrollY };
    };
    let step = function (now) {
      // Lissage indépendant de la fréquence de l'écran (60 ou 120 Hz).
      let k = 1 - Math.pow(0.88, Math.min(4, (now - (last || now)) / 16.7 || 1));
      last = now;
      cur.x += (target.x - cur.x) * k;
      cur.y += (target.y - cur.y) * k;
      let settled = Math.abs(target.x - cur.x) < 0.05 && Math.abs(target.y - cur.y) < 0.05;
      if (settled) { cur.x = target.x; cur.y = target.y; raf = 0; last = 0; }
      else raf = requestAnimationFrame(step);
      tiltEl.style.setProperty("--rx", cur.x.toFixed(2) + "deg");
      tiltEl.style.setProperty("--ry", cur.y.toFixed(2) + "deg");
      if (settled && cur.x === 0 && cur.y === 0) tiltEl.classList.remove("is-tilting");
    };
    let aim = function (x, y) {
      target.x = x; target.y = y;
      if (x || y) tiltEl.classList.add("is-tilting");
      if (!raf) raf = requestAnimationFrame(step);
    };
    let active = function () { return !reduceMotion && finePointer.matches; };
    tiltZone.addEventListener("pointerenter", function () { if (!cur.x && !cur.y) measure(); }, { passive: true });
    window.addEventListener("resize", function () { center = null; }, { passive: true });
    tiltZone.addEventListener("pointermove", function (e) {
      if (!active() || e.pointerType !== "mouse") return;
      if (!center) measure();
      // Position de la souris par rapport au centre du téléphone, bornée à ±1.
      let dx = Math.max(-1, Math.min(1, (e.pageX - center.x) / (window.innerWidth / 2)));
      let dy = Math.max(-1, Math.min(1, (e.pageY - center.y) / (window.innerHeight / 2)));
      aim(-dy * MAX, dx * MAX);
    }, { passive: true });
    tiltZone.addEventListener("pointerleave", function () { aim(0, 0); }, { passive: true });
    onReduceMotion(function (on) { if (on) aim(0, 0); });
  }

  /* ---------- Agrandissement des captures ----------
     Chaque capture des fonctionnalités devient un bouton qui l'ouvre en grand
     dans une fenêtre <dialog> native (Échap, clic à côté ou « Fermer »). */
  let shots = $$(".feature__visual .phone__screen > img");
  if (shots.length && typeof HTMLDialogElement === "function") {
    let box = document.createElement("dialog");
    box.className = "lightbox";
    // Le nom de la fenêtre est la description de la capture (lue une seule
    // fois : l'image agrandie a un alt vide, la légende porte le texte).
    box.setAttribute("aria-labelledby", "lightbox-caption");
    box.innerHTML =
      '<button class="lightbox__close" type="button">Fermer</button>' +
      '<figure class="lightbox__figure"><img class="lightbox__img" alt=""><figcaption class="lightbox__caption" id="lightbox-caption"></figcaption></figure>';
    document.body.appendChild(box);
    let bigImg = $(".lightbox__img", box);
    let caption = $(".lightbox__caption", box);
    let opener = null;
    let close = function () { if (box.open) box.close(); };
    box.addEventListener("close", function () {
      root.classList.toggle("has-lightbox", false);
      // Vider l'image : à la prochaine ouverture, pas de flash de l'ancienne capture.
      bigImg.removeAttribute("src");
      if (opener) opener.focus();
    });
    // Clic sur le fond (hors de l'image et du bouton) : fermer.
    box.addEventListener("click", function (e) {
      if (e.target === box || e.target.classList.contains("lightbox__figure")) close();
    });
    $(".lightbox__close", box).addEventListener("click", close);
    shots.forEach(function (img) {
      let btn = document.createElement("button");
      btn.type = "button";
      btn.className = "zoom";
      btn.setAttribute("aria-label", "Agrandir la capture : " + img.alt);
      img.parentNode.insertBefore(btn, img);
      btn.appendChild(img);
      let badge = document.createElement("span");
      badge.className = "zoom__badge";
      badge.setAttribute("aria-hidden", "true");
      badge.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.5 15.5 21 21M10.5 7.5v6M7.5 10.5h6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
      btn.appendChild(badge);
      btn.addEventListener("click", function () {
        opener = btn;
        bigImg.src = img.currentSrc || img.src;
        caption.textContent = img.alt || "Capture agrandie";
        root.classList.toggle("has-lightbox", true);
        box.showModal();
      });
    });
  }

  /* ---------- Année du copyright ---------- */
  $$("[data-year]").forEach(function (el) { el.textContent = String(new Date().getFullYear()); });
})();
