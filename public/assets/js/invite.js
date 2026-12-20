/* SuiviBaby — page d'invitation : affiche le code de parrainage présent dans l'URL (/invite/CODE),
   avec un bouton pour le copier. textContent uniquement (pas d'injection HTML), et seulement si
   le code a le format accepté par le serveur (lettres, chiffres, tirets, 4 à 20 caractères). */
(function () {
  "use strict";

  let match = /^\/invite\/([^/?#]+)\/?$/.exec(window.location.pathname);
  if (!match) return;
  let code;
  try { code = decodeURIComponent(match[1]).trim().toUpperCase(); } catch (e) { return; }
  if (!/^[A-Z0-9-]{4,20}$/.test(code)) return;

  let block = document.querySelector(".invite-code");
  let value = document.getElementById("invite-code");
  if (!block || !value) return;
  value.textContent = code;
  block.hidden = false;

  // Copie : seulement là où le presse-papiers est disponible (HTTPS, navigateur récent).
  let copy = block.querySelector(".invite-code__copy");
  let status = document.getElementById("invite-copy-status");
  if (!copy || !navigator.clipboard || !window.isSecureContext) return;
  copy.hidden = false;
  // Le libellé du bouton ne change pas : le résultat s'affiche sous le code et reste visible
  // (pas d'effacement automatique). On vide puis remplit le message pour qu'un lecteur d'écran
  // l'annonce à chaque clic, même identique.
  function say(text) {
    if (!status) return;
    status.textContent = "";
    setTimeout(function () { status.textContent = text; }, 50);
  }
  copy.addEventListener("click", function () {
    navigator.clipboard.writeText(code).then(function () {
      say("Code copié dans le presse-papiers.");
    }, function () {
      say("Copie impossible : notez le code affiché.");
    });
  });
})();
