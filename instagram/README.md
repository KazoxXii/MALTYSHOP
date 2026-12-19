# Publication automatique Instagram (@malty_web)

Publie chaque jour à 12 h le post prévu dans `~/Documents/MALTY - docs internes/instagram/file-attente.json`
via l'API officielle d'Instagram. Les images sont servies par le site dans `/ig/` (l'API exige une URL publique).

- `node instagram/instagram.js verifier` : teste le jeton
- `node instagram/instagram.js etat` : posts prévus / publiés
- `node instagram/instagram.js publier [--id post-03]`
- `bash instagram/installer-auto.sh` (ou `--retirer`)

Ajouter un post : déposer l'image dans `ig/` (puis pousser sur GitHub) et ajouter une entrée dans `file-attente.json`.
Le jeton (`.env`, INSTAGRAM_TOKEN) dure 60 jours et se renouvelle seul à chaque passage.
