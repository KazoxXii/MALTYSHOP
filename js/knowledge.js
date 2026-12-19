/**
 * KNOWLEDGE BASE - MALTY V2
 * Ce fichier centralise toute l'intelligence du site pour garantir la cohérence
 * entre les tarifs, la FAQ et les réponses de l'agent IA.
 */

window.MALTY_CONFIG = {
    // --- CONFIGURATION EXTERNE ---
    // Envoi des formulaires via l'API interne (Brevo). Plus fiable que le webhook Google Apps Script.
    webhookUrl: '/api/devis',

    // --- CATALOGUE DE PRODUITS WEB ---
    formules: [
        {
            id: 'landing',
            nom: 'Pack Landing Page Vendeuse',
            prix: 150,
            delai: '3 à 5 jours',
            desc: 'Une seule page pensée pour transformer vos visiteurs en clients. Idéal si vous avez une offre à vendre et des publicités à lancer.',
            detail: {
                pourQui: 'Vous démarrez, vous avez une offre à vendre et vous cherchez vos premiers clients. Vous n\'avez pas encore de site.',
                consiste: 'Une page unique, découpée en blocs qui amènent le visiteur jusqu\'à votre formulaire : accroche, présentation de l\'offre, preuves et témoignages, puis le bouton pour vous contacter. Tout est pensé pour une seule action : vous écrire.',
                recevez: ['La maquette validée avec vous', 'Les fichiers du site, qui vous appartiennent', 'Un formulaire de contact qui vous envoie les demandes par email', 'Les textes relus pour être clairs et efficaces'],
                etapes: 'Vous remplissez le brief en ligne, je vous envoie une maquette à valider, puis je livre les fichiers. Vous n\'avez rien à installer.',
                pasInclus: 'Les autres pages, le blog et la boutique en ligne. Ce pack ne contient qu\'une page.'
            },
            features: ['Conçue pour guider vers la prise de contact', 'Chargement très rapide', 'Parfaite sur mobile comme sur ordinateur', 'Hébergement libre, sans dépendance'],
            stripe: 'https://buy.stripe.com/14A8wJ6Jtgd17I48RS0oM05',
            paypal: 'https://paypal.me/Maltyzz/150',
            ventes: 203
        },
        {
            id: 'portfolio',
            nom: 'Pack Portfolio d\'Image',
            prix: 350,
            delai: '5 à 7 jours',
            desc: 'Une vitrine élégante pour montrer vos réalisations. Pour les créatifs, photographes et freelances qui vendent leur savoir-faire.',
            detail: {
                pourQui: 'Photographe, graphiste, architecte, décorateur, freelance : votre travail se regarde avant de se lire. Vous avez besoin d\'un endroit propre pour le montrer.',
                consiste: 'Un site de présentation autour de vos réalisations : une page d\'accueil qui donne le ton, une galerie classée par projet, une page pour vous présenter et une page contact. Les projets s\'ouvrent en grand pour être bien vus.',
                recevez: ['Une galerie de projets que vous pouvez compléter', 'Les pages accueil, à propos et contact', 'Des animations douces qui rendent la visite agréable', 'Vos photos compressées pour que le site reste rapide', 'Les fichiers du site'],
                etapes: 'Vous envoyez vos textes et vos photos, je monte la galerie, vous validez le rendu, puis je livre.',
                pasInclus: 'Le blog, la réservation en ligne et la vente en ligne.'
            },
            features: ['Galerie de projets soignée', 'Pages à propos et contact', 'Animations discrètes au défilement', 'Photos optimisées pour rester rapides'],
            stripe: 'https://buy.stripe.com/aFa00d4Bl1i78M8c440oM06',
            paypal: 'https://paypal.me/Maltyzz/350',
            ventes: 89
        },
        {
            id: 'vitrine',
            nom: 'Pack Site Vitrine Business',
            prix: 600,
            delai: '7 à 10 jours',
            desc: 'Un site complet de plusieurs pages, fait pour être trouvé sur Google et rassurer vos futurs clients.',
            detail: {
                pourQui: 'Artisan, commerçant, cabinet, entreprise locale : vos clients vous cherchent sur Google avant de vous appeler. Il faut qu\'on vous trouve et qu\'on vous comprenne en dix secondes.',
                consiste: 'Un site structuré en plusieurs pages : accueil, services, à propos, réalisations, actualités et contact. Le référencement est préparé dès la livraison pour que Google comprenne ce que vous faites et où vous vous trouvez.',
                recevez: ['Jusqu\'à 6 pages rédigées avec vous', 'Un blog pour publier vos actualités', 'Des formulaires qui arrivent dans votre boîte mail', 'La connexion avec votre fiche Google', 'Le référencement de base mis en place', 'Les fichiers du site'],
                etapes: 'Vous remplissez le brief, nous validons l\'arborescence ensemble, je construis le site, vous relisez, je mets en ligne.',
                pasInclus: 'La boutique en ligne et l\'application mobile. Ils font l\'objet de packs à part.'
            },
            features: ['Jusqu\'à 6 pages sur mesure', 'Référencement Google travaillé', 'Blog pour publier vos actualités', 'Formulaires et fiche Google connectés'],
            stripe: 'https://buy.stripe.com/dRm8wJaZJ8KzgeA4BC0oM07',
            paypal: 'https://paypal.me/Maltyzz/600',
            recommended: true,
            ventes: 127
        },
        {
            id: 'premium',
            nom: 'Solution Web Sur-Mesure',
            prix: 950,
            delai: '14 à 21 jours',
            desc: 'On part de votre besoin exact : réservation, catalogue, espace client… Le site est construit à la main pour vous, sans modèle.',
            detail: {
                pourQui: 'Votre activité ne rentre pas dans un format standard : vous prenez des rendez-vous, vous gérez un catalogue, vous devez laisser vos clients se connecter.',
                consiste: 'On commence par un échange pour cadrer exactement ce dont vous avez besoin. Le site est ensuite dessiné et développé pour ce besoin précis : pas de fonctionnalité inutile, pas de modèle réutilisé à d\'autres clients.',
                recevez: ['Un cahier des charges écrit et validé', 'Un design dessiné pour votre marque', 'Les fonctionnalités prévues au cahier des charges', 'Un guide pour mettre le site en ligne vous-même', 'Tous les fichiers du site'],
                etapes: 'Nous cadrons le besoin, je vous présente une maquette, vous validez, je développe, puis on teste ensemble avant la mise en ligne.',
                pasInclus: 'L\'hébergement et le nom de domaine, qui restent à votre nom.'
            },
            features: ['Cahier des charges établi ensemble', 'Fonctionnalités adaptées à votre métier', 'Design unique, sans modèle tout fait', 'Guide de mise en ligne inclus'],
            stripe: 'https://buy.stripe.com/7sY9AN8RB8Kz0fC4BC0oM08',
            paypal: 'https://paypal.me/Maltyzz/950',
            ventes: 42
        },
        {
            id: 'mobile-app',
            nom: 'Application Mobile iOS / Android',
            prix: 1200,
            delai: '14 à 21 jours',
            desc: 'Une application installable sur iPhone et Android, publiée sur les deux boutiques.',
            detail: {
                pourQui: 'Vous avez une idée d\'application et vous voulez la voir exister sur les téléphones de vos utilisateurs.',
                consiste: 'Une application développée pour iPhone et Android à partir d\'une seule base, avec une interface dessinée pour votre marque. Elle est publiée sur l\'App Store et sur le Google Play Store, et elle peut envoyer des notifications à vos utilisateurs.',
                recevez: ['Les maquettes de l\'application', 'Le développement pour iPhone et Android', 'La publication sur les deux boutiques', 'Les notifications push', 'Les mises à jour après la sortie'],
                etapes: 'Nous cadrons les fonctionnalités, je présente les maquettes, vous validez, je développe et je publie sur les deux boutiques.',
                pasInclus: 'Les comptes développeur Apple et Google, qui sont créés à votre nom et facturés directement par les boutiques.'
            },
            features: ['Interface dessinée pour vous', 'Publication sur l\'App Store et Google Play', 'Notifications push', 'Fonctionne même sans connexion', 'Mises à jour incluses'],
            stripe: '',
            paypal: '',
            ventes: 0
        }
    ],

    // --- FAQ COMPLETE ---
    faq: [
        { 
            q: "Quelles technologies utilisez-vous ?", 
            a: "Je code le site à la main en HTML, CSS et JavaScript, sans framework lourd. C'est ce qui donne un site très léger : il s'affiche en moins d'une seconde, se sécurise facilement et coûte moins cher à héberger. Pour un projet plus complexe (boutique en ligne, espace client), j'utilise les outils adaptés au besoin.",
            keywords: ['techno', 'langage', 'code', 'html', 'css', 'js', 'javascript', 'react', 'vanilla']
        },
        { 
            q: "Mon site sera-t-il bien référencé sur Google ?", 
            a: "Oui. Le référencement est préparé dès la livraison : titres et textes clairs, images allégées, site rapide et affichage correct sur mobile. C'est ce qui permet à Google de comprendre ce que vous faites et de vous proposer quand quelqu'un cherche votre activité.",
            keywords: ['seo', 'google', 'referencement', 'trouver', 'position', 'recherche']
        },
        { 
            q: "Le site est-il adapté aux smartphones ?", 
            a: "Oui, c'est prévu dès le départ. Le site s'affiche correctement sur téléphone, tablette et ordinateur, quelle que soit la taille de l'écran. Plus de la moitié des visiteurs viennent du téléphone : c'est la première chose que je vérifie.",
            keywords: ['mobile', 'telephone', 'smartphone', 'tablette', 'responsive', 'ecran']
        },
        { 
            q: "Combien coûte réellement un site ?", 
            a: "Les prix sont fixes et annoncés avant le début du projet : 150€ pour une page de vente, 350€ pour un portfolio, 600€ pour un site vitrine complet, 950€ pour une solution sur-mesure et 1 200€ pour une application mobile. Un seul paiement, pas d'abonnement caché.",
            keywords: ['prix', 'tarif', 'argent', 'cout', 'combien', 'payer', 'mensuel', 'abonnement']
        },
        { 
            q: "Quel est le délai moyen de livraison ?", 
            a: "De 3 à 5 jours pour une page de vente, 5 à 7 jours pour un portfolio, 7 à 10 jours pour un site vitrine, et 14 à 21 jours pour une solution sur-mesure ou une application mobile. Le délai exact est confirmé avant de commencer.",
            keywords: ['delai', 'temps', 'jour', 'semaine', 'long', 'livraison', 'finir']
        },
        { 
            q: "Gérez-vous l'hébergement et le nom de domaine ?", 
            a: "Non. L'achat du nom de domaine et de l'hébergement reste à votre charge et à votre nom. Je vous livre les fichiers prêts à être mis en ligne, et le site comprend un guide pour choisir et configurer votre hébergeur.",
            keywords: ['hosting', 'heberge', 'serveur', 'ovh', 'netlify', 'vercel', 'hostinger', 'domaine', 'nom']
        },
        { 
            q: "Puis-je modifier moi-même le texte et les photos ?", 
            a: "Oui, sur les packs Portfolio, Vitrine et sur-mesure : j'installe une interface simple pour changer vos textes et vos images sans toucher au code. Pour la page de vente, les modifications se font par mes soins. Je fournis aussi un guide pour gérer votre site (hébergement, mise en ligne).",
            keywords: ['admin', 'modifier', 'changer', 'contenu', 'cms', 'main', 'autonomie', 'editer', 'self', 'autonome']
        },
        { 
            q: "Comment se déroule le paiement ?", 
            a: "Le prix est fixe et annoncé avant de commencer. Vous réglez un acompte de 50 % par carte bancaire (paiement sécurisé Stripe) une fois le brief envoyé, puis le solde à la livraison. Une facture est fournie. Aucun abonnement.",
            keywords: ['paiement', 'payer', 'stripe', 'paypal', 'carte', 'cb', 'securise']
        },
        { 
            q: "Et si je veux changer des choses après la livraison ?", 
            a: "Vous avez 30 jours pour me signaler un bug ou un affichage cassé : je corrige gratuitement. Ensuite, toute modification de contenu ou de design se demande ponctuellement, ou est incluse dans la formule de maintenance.",
            keywords: ['support', 'aide', 'apres', 'maintenance', 'modifier', 'bug']
        },
        { 
            q: "Proposez-vous un service de maintenance ?", 
            a: "Oui, à 19€ ou 39€ par mois selon la formule : mises à jour de sécurité, sauvegardes, surveillance du site et support. Consultez la page Maintenance pour le détail de chaque formule.",
            keywords: ['maintenance', 'mensuel', 'abonnement', 'support', 'mise a jour', 'backup', 'securite']
        },
        { 
            q: "Le site est-il sécurisé ?", 
            a: "Oui. Le site est livré avec une connexion chiffrée (le cadenas https dans le navigateur) et aucune donnée de visiteur stockée sans nécessité. Une fois installé sur votre hébergeur, vos données et celles de vos visiteurs sont protégées.",
            keywords: ['securite', 'ssl', 'cadenas', 'pirate', 'hacker', 'donnees']
        },
        { 
            q: "Pourquoi vos prix sont-ils si compétitifs ?", 
            a: "Je suis indépendant : pas de frais d'agence, pas d'équipe à payer, pas de licence à revendre. Vous payez le temps passé sur votre site, rien d'autre.",
            keywords: ['pourquoi', 'pas cher', 'bas', 'agence', 'prix']
        },
        { 
            q: "Pourquoi pas WordPress ou Wix ?", 
            a: "Ces outils vont bien pour un blog personnel. Pour un site professionnel, ils demandent des extensions payantes chaque année, se ralentissent avec le temps et sont la cible privilégiée des attaquants. Mes sites sont codés à la main : rapides, sans abonnement, et le site reste à vous.",
            keywords: ['wordpress', 'wix', 'cms', 'template', 'site builder', 'builder', 'squarespace', 'shopify']
        },
        { 
            q: "Comment se passe la livraison du site ?", 
            a: "Vous remplissez le brief en ligne et réglez l'acompte de 50 %. À partir de vos réponses (contenu, couleurs, inspirations), je construis le site et vous envoie un premier aperçu sous 48h. Vous validez les ajustements au fur et à mesure. À la fin du délai annoncé, je vous livre les fichiers avec un guide pas à pas, et je peux vous accompagner pour la mise en ligne.",
            keywords: ['livraison', 'processus', 'etapes', 'deroule', 'comment ca se passe', 'projet', 'deroulement']
        },
        { 
            q: "Quelle est la garantie ?", 
            a: "30 jours après la livraison : si un bug, un affichage cassé ou un problème technique survient, je le corrige gratuitement. Les ajouts (nouveau texte, nouvelle page) sont payants, comme toute prestation.",
            keywords: ['garantie', 'satisfait', 'rembourse', 'apres vente', 'bug', 'correction', 'sav']
        }
    ],

    // --- LOGIQUE IA MALTY FREELANCE ---
    ai: {
        intro: "Bonjour ! Je suis Malty, votre développeur web indépendant. Je vends des sites web rapides, livrés prêts à mettre en ligne. Quel pack souhaitez-vous acquérir aujourd'hui ?",
        unknown: "En tant que créateur web, je me concentre sur le design et le code de votre futur outil de vente. Pour cette question précise, je peux vous orienter vers la meilleure solution pour votre activité.",
        proactive: " Pour commander votre site et recevoir vos fichiers dans les meilleurs délais, je vous suggère de remplir une demande de devis.",
        
        expertKnowledge: [
            {
                category: 'service_coeur',
                keywords: ['faire', 'quoi', 'service', 'travail', 'metier', 'creer', 'conception'],
                response: "Je vends le design et les fichiers complets de votre site web. Je crée des pages rapides et soignées que vous pouvez héberger où vous le souhaitez."
            },
            {
                category: 'performance',
                keywords: ['vitesse', 'lent', 'rapide', 'performance', 'chargement', 'score', 'lighthouse'],
                response: "La performance est ma priorité. Les sites que je vends s'affichent presque instantanément, sur mobile comme sur ordinateur, une fois mis en ligne."
            },
            {
                category: 'seo',
                keywords: ['seo', 'google', 'referencement', 'trouver', 'visibilite'],
                response: "Le site que je vous livre est prêt pour Google : titres, textes et vitesse sont préparés pour que Google comprenne ce que vous faites et vous propose dans les résultats."
            },
            {
                category: 'support_aide',
                keywords: ['aide', 'aider', 'support', 'apres', 'domaine', 'hebergeur', 'configurer'],
                response: "Mon travail consiste à vous livrer les fichiers de votre site. Je ne fournis pas l'hébergement ni le nom de domaine, mais je peux vous conseiller sur les meilleurs choix pour votre projet."
            },
            {
                category: 'business',
                keywords: ['prix', 'cher', 'budget', 'tarif', 'pourquoi'],
                response: "Mes tarifs sont forfaitaires et directs : 50 % d'acompte après le brief, le solde à la livraison, sans frais mensuels ni intermédiaire d'agence."
            }
        ],

        getBestResponse: function(userInput) {
            const input = userInput.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            let bestResponse = "";
            let maxScore = 0;

            // 1. Tester la FAQ standard
            window.MALTY_CONFIG.faq.forEach(item => {
                let score = 0;
                item.keywords.forEach(kw => {
                    const normalizedKw = kw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                    if (input.includes(normalizedKw)) score += normalizedKw.length * 1.5;
                });
                if (score > maxScore) {
                    maxScore = score;
                    bestResponse = item.a;
                }
            });

            // 2. Tester la connaissance Freelance
            this.expertKnowledge.forEach(item => {
                let score = 0;
                item.keywords.forEach(kw => {
                    const normalizedKw = kw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                    if (input.includes(normalizedKw)) score += normalizedKw.length * 2;
                });
                if (score > maxScore) {
                    maxScore = score;
                    bestResponse = item.response;
                }
            });

            if (maxScore < 4) return this.unknown;
            if (maxScore > 8 && !input.includes('devis')) bestResponse += this.proactive;

            return bestResponse;
        }
    }
};
