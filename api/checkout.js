const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { setCors } = require('./lib');

// Prix des packs en centimes — source unique côté serveur pour calculer
// l'acompte. Le client affiche les mêmes prix, mais c'est ICI que l'argent
// est décidé : jamais le montant ne vient du navigateur.
const PACKS = {
  landing:      { name: 'Pack Landing Page Vendeuse', total: 15000 },
  portfolio:    { name: 'Pack Portfolio d\'Image', total: 35000 },
  vitrine:      { name: 'Pack Site Vitrine Business', total: 60000 },
  premium:      { name: 'Solution Web Sur-Mesure', total: 95000 },
  'mobile-app': { name: 'Application Mobile iOS / Android', total: 120000 }
};

module.exports = async (req, res) => {
  setCors(req, res);
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  
  try {
    const { plan, email, firstName, lastName, domain, action, pack, name } = req.body;

    // ---- Acompte de 50 % sur un pack de site (paiement unique) ----
    if (action === 'deposit') {
      const p = PACKS[pack];
      if (!p) {
        return res.status(400).json({ error: 'Pack inconnu' });
      }
      const mail = String(email || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
        return res.status(400).json({ error: 'Email invalide' });
      }

      const deposit = Math.round(p.total / 2); // 75 / 175 / 300 / 475 / 600 €
      const solde = p.total - deposit;
      const origin = req.headers.origin || 'https://www.maltyprod.com';

      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        customer_email: mail,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: deposit,
              product_data: {
                name: 'Acompte 50 % — ' + p.name,
                description: 'Acompte de 50 % sur ' + p.name + '. Solde de ' +
                  (solde / 100) + ' € réglé à la livraison.'
              }
            }
          }
        ],
        success_url: origin + '/merci.html?acompte=1&pack=' + encodeURIComponent(pack) +
          '&amount=' + (deposit / 100) + '&session_id={CHECKOUT_SESSION_ID}',
        cancel_url: origin + '/brief.html?pack=' + encodeURIComponent(pack),
        metadata: {
          type: 'acompte',
          pack: pack,
          packName: p.name,
          email: mail,
          name: String(name || ''),
          total: String(p.total),
          deposit: String(deposit)
        }
      });

      return res.status(200).json({ url: session.url, amount: deposit });
    }

    if (!plan || !email) {
      return res.status(400).json({ error: 'Plan and email required' });
    }
    
    // Price IDs from Stripe Dashboard
    const PRICE_IDS = {
      essentiel: process.env.STRIPE_PRICE_ESSENTIEL || 'price_essentiel_monthly',
      premium: process.env.STRIPE_PRICE_PREMIUM || 'price_premium_monthly'
    };
    
    const priceId = PRICE_IDS[plan];
    if (!priceId) {
      return res.status(400).json({ error: 'Invalid plan' });
    }
    
    // Create Stripe Checkout Session
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      customer_email: email,
      line_items: [
        {
          price: priceId,
          quantity: 1
        }
      ],
      success_url: `${req.headers.origin || 'https://maltyprod.com'}/espace-client.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${req.headers.origin || 'https://maltyprod.com'}/abonnement.html`,
      metadata: {
        firstName: firstName || '',
        lastName: lastName || '',
        domain: domain || '',
        plan: plan
      },
      subscription_data: {
        metadata: {
          firstName: firstName || '',
          lastName: lastName || '',
          domain: domain || '',
          plan: plan
        }
      }
    });
    
    return res.status(200).json({ url: session.url });
    
  } catch (error) {
    console.error('Stripe error:', error.message);
    return res.status(500).json({ error: error.message });
  }
};