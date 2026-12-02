// Miniatures 400 px des photos de jalons (S7.3) : voir functions/thumbnails.js.
// Les miroirs de l'ancien bucket US (mirrorLegacyPhotoUpload / Delete) ont été
// retirés le 2026-12-02 (SUIVI_ACTIONS 1.8) : plus aucune app n'y écrit depuis
// le 2026-11-02 et toutes les photos sont copiées dans le bucket UE.
const generatePhotoThumbnail = require("../../thumbnails").generatePhotoThumbnail;
const deletePhotoThumbnail = require("../../thumbnails").deletePhotoThumbnail;

module.exports = {
  deletePhotoThumbnail,
  generatePhotoThumbnail,
};
