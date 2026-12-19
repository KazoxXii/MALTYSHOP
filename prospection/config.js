// Réglages de la prospection MALTY. Modifie librement.
module.exports = {
  ville: 'Grenoble',

  // Types d'établissements (OpenStreetMap « amenity ») inclus en plus des commerces, artisans et bureaux.
  amenities: ['restaurant', 'cafe', 'bar', 'fast_food', 'dentist', 'doctors', 'veterinary'],

  // Catégories exclues (en plus des enseignes de chaînes, toujours ignorées).
  exclure: ['supermarket', 'convenience', 'kiosk', 'vacant', 'government', 'charity', 'mobile_phone', 'association', 'ngo', 'religion', 'educational_institution', 'political_party', 'union', 'employment_agency', 'company', 'insurance', 'bank', 'estate_agent', 'medical_supply'],

  // Limites : rester bien en dessous des seuils anti-spam et garder une bonne réputation d'envoi.
  // Domaines d'enseignes, de réseaux ou de salles : jamais contactés.
  domainesExclus: ['fram.fr', 'la-belle-electrique.com', 'spie.com', 'proman-interim.com', 'securitas.fr', 'groupe-helios.com', 'alp-confort.fr'],

  maxParJour: 15,
  pauseEntreEnvoisSec: 45,
  relanceApresJours: 5, // une seule relance, puis plus rien
  auditParJour: 150,

  signature: {
    prenom: 'Malty',
    email: 'contact@maltyprod.com',
    site: 'https://www.maltyprod.com'
  }
};
