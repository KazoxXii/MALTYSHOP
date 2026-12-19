// Réglages de la prospection MALTY. Modifie librement.
module.exports = {
  ville: 'Grenoble',

  // Types d'établissements (OpenStreetMap « amenity ») inclus en plus des commerces, artisans et bureaux.
  amenities: ['restaurant', 'cafe', 'bar', 'fast_food', 'dentist', 'doctors', 'veterinary'],

  // Catégories exclues (en plus des enseignes de chaînes, toujours ignorées).
  exclure: ['supermarket', 'convenience', 'kiosk', 'vacant', 'government', 'charity', 'mobile_phone', 'association', 'ngo', 'religion', 'educational_institution', 'political_party', 'union'],

  // Limites : rester bien en dessous des seuils anti-spam et garder une bonne réputation d'envoi.
  // Domaines d'enseignes, de réseaux ou de salles : jamais contactés.
  domainesExclus: ['fram.fr', 'la-belle-electrique.com'],

  maxParJour: 15,
  pauseEntreEnvoisSec: 45,
  relanceApresJours: 5, // une seule relance, puis plus rien
  auditParJour: 150,

  signature: {
    prenom: 'Cameron', // à corriger si besoin
    email: 'maltyz@outlook.fr',
    site: 'https://www.maltyprod.com'
  }
};
