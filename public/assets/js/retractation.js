/* Fonction de rétractation (art. L221-21 du Code de la consommation).
   Étape 1 : « Se rétracter du contrat ici » vérifie le formulaire et affiche le
   récapitulatif. Étape 2 : « Confirmer la rétractation » envoie la demande à
   /api/retractation (même origine), puis affiche le numéro, la date et l'heure. */
(function () {
  "use strict";

  let form = document.getElementById("retractForm");
  if (!form) return;

  let formError = document.getElementById("formError");
  let recap = document.getElementById("recap");
  let recapTitle = document.getElementById("recap-title");
  let recapList = document.getElementById("recapList");
  let confirmBtn = document.getElementById("confirmBtn");
  let editBtn = document.getElementById("editBtn");
  let reviewBtn = document.getElementById("reviewBtn");
  let sending = document.getElementById("sending");
  let done = document.getElementById("done");
  let doneTitle = document.getElementById("done-title");
  let dateInput = document.getElementById("f-date");

  let STORES = { app_store: "App Store (Apple)", google_play: "Google Play" };
  let PLANS = { monthly: "Abonnement mensuel", annual: "Abonnement annuel", lifetime: "Achat à vie" };
  let EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
  let ORDER_RE = /^(?:GPA\.\d{4}-\d{4}-\d{4}-\d{4,6}(?:\.\.\d{1,4})?|[A-Za-z0-9]{6,40})$/;
  let SUPPORT = "support@suivibaby.com";
  // Caractères invisibles (largeur nulle, marques et forçages bidirectionnels),
  // retirés comme le fait le serveur.
  let INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

  // Champ → élément à mettre en évidence (le fieldset pour les boutons radio).
  let FIELDS = {
    name: { el: document.getElementById("f-name"), err: document.getElementById("f-name-err") },
    email: { el: document.getElementById("f-email"), err: document.getElementById("f-email-err") },
    store: { el: document.getElementById("f-store"), err: document.getElementById("f-store-err"), radio: "store" },
    plan: { el: document.getElementById("f-plan"), err: document.getElementById("f-plan-err"), radio: "plan" },
    purchaseDate: { el: dateInput, err: document.getElementById("f-date-err") },
    orderId: { el: document.getElementById("f-order"), err: document.getElementById("f-order-err") },
  };
  let ORDER = ["name", "email", "store", "plan", "purchaseDate", "orderId"];
  let errorTimer = null;

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function todayIso() {
    let d = new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  if (dateInput) dateInput.max = todayIso();

  function radioValue(name) {
    let checked = form.querySelector('input[name="' + name + '"]:checked');
    return checked ? checked.value : "";
  }

  function clean(value) { return value.replace(INVISIBLE_RE, "").trim(); }

  function readValues() {
    return {
      name: clean(form.elements.name.value).replace(/\s+/g, " "),
      email: clean(form.elements.email.value),
      store: radioValue("store"),
      plan: radioValue("plan"),
      purchaseDate: form.elements.purchaseDate.value,
      orderId: clean(form.elements.orderId.value),
      hp_x: form.elements.hp_x.value,
    };
  }

  function validate(v) {
    let errors = {};
    if (v.name.length < 2 || v.name.length > 100) errors.name = "Indiquez votre nom (2 à 100 caractères).";
    if (!v.email || v.email.length > 254 || !EMAIL_RE.test(v.email)) {
      errors.email = "Indiquez l'adresse e-mail de votre compte SuiviBaby (exemple : nom@domaine.fr).";
    }
    if (!STORES[v.store]) errors.store = "Choisissez le store de l'achat : App Store ou Google Play.";
    if (!PLANS[v.plan]) errors.plan = "Choisissez la formule achetée : mensuelle, annuelle ou à vie.";
    // Facultative ; un navigateur qui ne connaît pas type=date peut laisser une saisie libre.
    if (v.purchaseDate && (!/^\d{4}-\d{2}-\d{2}$/.test(v.purchaseDate) || v.purchaseDate < "2020-01-01" || v.purchaseDate > todayIso())) {
      errors.purchaseDate = "Indiquez une date d'achat valide, qui n'est pas dans le futur, ou laissez ce champ vide.";
    }
    if (v.orderId && !ORDER_RE.test(v.orderId)) {
      errors.orderId = "Numéro de commande non reconnu (exemple : GPA.1234-5678-9012-34567, ou le n° Apple). Ce champ est facultatif.";
    }
    return errors;
  }

  function radios(key) {
    return FIELDS[key].radio ? form.querySelectorAll('input[name="' + FIELDS[key].radio + '"]') : [];
  }

  function clearErrors() {
    if (errorTimer) clearTimeout(errorTimer);
    errorTimer = null;
    ORDER.forEach(function (k) {
      let f = FIELDS[k];
      f.err.hidden = true;
      f.err.textContent = "";
      f.el.removeAttribute("aria-invalid");
      if (f.radio) {
        f.el.classList.remove("field--invalid");
        radios(k).forEach(function (r) {
          r.removeAttribute("aria-invalid");
          r.removeAttribute("aria-describedby");
        });
      }
    });
    formError.hidden = true;
    formError.textContent = "";
  }

  function focusField(key) {
    let f = FIELDS[key];
    if (f.radio) {
      let first = form.querySelector('input[name="' + f.radio + '"]');
      if (first) first.focus();
    } else {
      f.el.focus();
    }
  }

  // Erreurs sous chaque champ (aria-invalid + aria-describedby, y compris sur
  // chaque bouton radio), résumé dans la zone live, puis focus sur le premier
  // champ en erreur : le champ annonce lui-même son message d'erreur.
  function showErrors(errors) {
    let keys = ORDER.filter(function (k) { return errors[k]; });
    keys.forEach(function (k) {
      let f = FIELDS[k];
      f.err.textContent = errors[k];
      f.err.hidden = false;
      if (f.radio) {
        f.el.classList.add("field--invalid");
        radios(k).forEach(function (r) {
          r.setAttribute("aria-invalid", "true");
          r.setAttribute("aria-describedby", f.err.id);
        });
      } else {
        f.el.setAttribute("aria-invalid", "true");
      }
    });
    if (keys.length) {
      showGlobalError(keys.length === 1 ? "1 champ à corriger." : keys.length + " champs à corriger.", function () {
        focusField(keys[0]);
      });
    }
  }

  // Le texte est posé après l'affichage pour que la zone live l'annonce ; le
  // focus est placé ensuite, dans le même délai, pour ne pas couper l'annonce.
  function showGlobalError(message, focusAfter) {
    formError.hidden = false;
    if (errorTimer) clearTimeout(errorTimer);
    errorTimer = setTimeout(function () {
      errorTimer = null;
      formError.textContent = message;
      if (focusAfter) focusAfter();
    }, 50);
  }

  function formatParis(date) {
    try {
      return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short" }).format(date) + " (heure de Paris)";
    } catch (_e) {
      return date.toLocaleString("fr-FR");
    }
  }

  function formatDay(iso) {
    let p = iso.split("-");
    let d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    try {
      return new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", dateStyle: "long" }).format(d);
    } catch (_e) {
      return p[2] + "/" + p[1] + "/" + p[0];
    }
  }

  function renderRecap(v) {
    let rows = [
      ["Nom", v.name],
      ["E-mail du compte", v.email],
      ["Store", STORES[v.store]],
      ["Formule", PLANS[v.plan]],
      ["Date d'achat", v.purchaseDate ? formatDay(v.purchaseDate) : "non renseignée"],
      ["N° de commande", v.orderId || "non renseigné"],
    ];
    recapList.textContent = "";
    rows.forEach(function (r) {
      let dt = document.createElement("dt");
      dt.textContent = r[0];
      let dd = document.createElement("dd");
      dd.textContent = r[1];
      recapList.appendChild(dt);
      recapList.appendChild(dd);
    });
  }

  let pending = null;

  function showStep(step) {
    form.hidden = step !== "form";
    recap.hidden = step !== "recap";
    done.hidden = step !== "done";
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearErrors();
    let v = readValues();
    let errors = validate(v);
    if (Object.keys(errors).length) {
      showErrors(errors);
      return;
    }
    pending = v;
    renderRecap(v);
    sending.textContent = "";
    showStep("recap");
    recapTitle.focus();
  });

  editBtn.addEventListener("click", function () {
    showStep("form");
    reviewBtn.focus();
  });

  function setBusy(busy) {
    confirmBtn.disabled = busy;
    editBtn.disabled = busy;
    confirmBtn.setAttribute("aria-busy", String(busy));
    sending.textContent = busy ? "Envoi de votre demande…" : "";
  }

  function backToFormWithError(message, fields) {
    showStep("form");
    if (fields && Object.keys(fields).length) {
      showErrors(fields);
    } else {
      showGlobalError(message, function () { formError.focus(); });
    }
  }

  confirmBtn.addEventListener("click", function () {
    if (!pending || confirmBtn.disabled) return;
    setBusy(true);
    fetch("/api/retractation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(pending),
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          return { status: res.status, body: body || {} };
        });
      })
      .then(function (r) {
        setBusy(false);
        if (r.status === 200 && r.body.ok && r.body.requestId) {
          showDone(r.body, pending.email);
          return;
        }
        if (r.status === 400 && r.body.fields) {
          backToFormWithError("", r.body.fields);
          return;
        }
        let message = r.body.message
          || (r.status === 429
            ? "Trop de demandes envoyées. Réessayez plus tard ou écrivez à " + SUPPORT + "."
            : "Votre demande n'a pas pu être envoyée. Réessayez dans un instant ou écrivez à " + SUPPORT + ".");
        backToFormWithError(message);
      })
      .catch(function () {
        setBusy(false);
        backToFormWithError("Connexion impossible : votre demande n'a pas été envoyée. Vérifiez votre connexion et réessayez, ou écrivez à " + SUPPORT + ".");
      });
  });

  function showDone(body, email) {
    document.getElementById("doneId").textContent = body.requestId;
    let at = new Date(body.receivedAt);
    document.getElementById("doneAt").textContent = isNaN(at.getTime()) ? formatParis(new Date()) : formatParis(at);
    document.getElementById("doneEmail").textContent = email;
    document.getElementById("doneMailOk").hidden = !body.emailSent;
    document.getElementById("doneMailKo").hidden = !!body.emailSent;
    pending = null;
    form.reset();
    showStep("done");
    doneTitle.focus();
  }
})();
