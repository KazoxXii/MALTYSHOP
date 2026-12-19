# Prospection automatique MALTY

Trouve les commerces et entreprises de Grenoble (OpenStreetMap), vérifie leur site
(https, mobile, copyright ancien), récupère leur email public et leur écrit un email
personnalisé, avec une relance unique 5 jours plus tard. Plafond : 15 emails par jour.

Les données restent hors du site : `~/Documents/MALTY - docs internes/prospection/`.

```
node prospection/prospect.js chercher             # met à jour la base
node prospection/prospect.js emails               # brouillons à relire (HTML)
node prospection/prospect.js envoyer              # simulation
node prospection/prospect.js envoyer --confirmer  # envoi réel
node prospection/prospect.js appels               # CSV des entreprises à appeler
node prospection/prospect.js stop email@x.fr      # quelqu'un répond STOP
node prospection/prospect.js repondu email@x.fr   # quelqu'un a répondu : plus de relance
bash prospection/installer-auto.sh                # automatique, lun-ven 9 h 30
```

Envoi : identifiants SMTP Brevo dans `~/Documents/MALTY - docs internes/prospection/.env`
(`BREVO_SMTP_LOGIN=...` et `BREVO_SMTP_KEY=...`). Réglages dans `config.js`.
