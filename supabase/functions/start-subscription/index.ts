// supabase/functions/start-subscription/index.ts
// Lance l'abonnement individuel d'un praticien SUR SA CARTE DÉJÀ ENREGISTRÉE (create-card-setup-session
// puis sync-card), d'un clic, sans repasser par la page de paiement. Appelée par le navigateur avec
// le JWT du praticien.
//
// Règles (imposées ici, jamais seulement par l'écran) :
//   * seul un praticien dont le dossier est VÉRIFIÉ peut s'abonner (comme create-checkout-session) ;
//   * il faut une carte enregistrée, et pas d'abonnement déjà en cours (ni offre « fondateur ») ;
//   * si la banque demande une validation ou refuse, rien n'est créé : on renvoie `card_needs_action`
//     ou `card_refused` et l'écran propose la page de paiement classique en secours ;
//   * l'offre n'est JAMAIS activée ici : seule la confirmation signée de Stripe (webhook) le fait.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { buildSubscriptionOnCardParams, checkBillingConfig, subscriptionStartError } from '../_shared/billing.ts'
import { doctorAlreadySubscribed, isPrelaunch, stripePost } from '../_shared/billingDb.ts'

const supabaseAdmin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '')
    const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(jwt)
    if (authErr || !user) return json({ ok: false, error: 'unauthorized' }, 401)

    if (await isPrelaunch(supabaseAdmin)) return json({ ok: false, error: 'prelaunch' }, 403)

    const config = checkBillingConfig('pro', Deno.env.toObject())
    if (!config.ok) {
      console.error('start-subscription: configuration Stripe —', config.problem)
      return json({ ok: false, error: config.code }, 503)
    }

    const { data: doctor, error: doctorErr } = await supabaseAdmin
      .from('doctors').select('id, plan, verification_status').eq('user_id', user.id).maybeSingle()
    if (doctorErr) {
      console.error('start-subscription: lecture du praticien', doctorErr)
      return json({ ok: false, error: 'internal' }, 500)
    }
    if (!doctor) return json({ ok: false, error: 'not_a_doctor' }, 403)
    if (doctor.verification_status !== 'verified') return json({ ok: false, error: 'not_verified' }, 403)

    if (await doctorAlreadySubscribed(supabaseAdmin, doctor)) return json({ ok: false, error: 'already_subscribed' }, 409)

    const [{ data: card, error: cardErr }, { data: customer, error: custErr }] = await Promise.all([
      supabaseAdmin.from('billing_cards').select('stripe_payment_method_id').eq('user_id', user.id).maybeSingle(),
      supabaseAdmin.from('billing_customers').select('stripe_customer_id').eq('user_id', user.id).maybeSingle(),
    ])
    if (cardErr || custErr) {
      console.error('start-subscription: lecture de la carte', cardErr ?? custErr)
      return json({ ok: false, error: 'internal' }, 500)
    }
    if (!card || !customer) return json({ ok: false, error: 'no_card' }, 409)

    const params = buildSubscriptionOnCardParams({
      customerId: customer.stripe_customer_id,
      priceId: config.priceId,
      paymentMethodId: card.stripe_payment_method_id,
      targetId: doctor.id,
      userId: user.id,
      automaticTax: Deno.env.get('STRIPE_AUTOMATIC_TAX') === 'true',
    })
    // Clé d'idempotence à la minute : un double clic ou un nouvel essai du navigateur ne crée
    // qu'un seul abonnement.
    const created = await stripePost(config.secretKey, 'subscriptions', params,
      `start-subscription-${doctor.id}-${Math.floor(Date.now() / 60_000)}`)
    if (!created.ok) {
      console.error('start-subscription: abonnement Stripe', created.status, JSON.stringify(created.body).slice(0, 500))
      const code = subscriptionStartError(created.status, created.body)
      return json({ ok: false, error: code }, code === 'stripe_error' ? 502 : 402)
    }
    return json({ ok: true })
  } catch (e) {
    console.error('start-subscription', e)
    return json({ ok: false, error: 'internal' }, 500)
  }
})
