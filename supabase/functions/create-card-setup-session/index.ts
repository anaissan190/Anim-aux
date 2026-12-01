// supabase/functions/create-card-setup-session/index.ts
// Ouvre la page Stripe qui ENREGISTRE la carte du praticien sans rien prélever (Checkout en mode
// « setup »). Appelée par le navigateur avec le JWT du praticien, dès l'inscription : le dossier
// n'a pas besoin d'être validé puisque rien n'est débité. Au retour, l'écran appelle sync-card.
//
// Règles (imposées ici, jamais seulement par l'écran) :
//   * réservé aux praticiens ;
//   * fermé pendant la phase de pré-lancement, comme tout paiement ;
//   * l'offre n'est JAMAIS touchée : enregistrer une carte n'active rien.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { buildCardSetupParams, checkStripeSecret } from '../_shared/billing.ts'
import { ensureStripeCustomer, isPrelaunch, stripePost } from '../_shared/billingDb.ts'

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

    const config = checkStripeSecret(Deno.env.toObject())
    if (!config.ok) {
      console.error('create-card-setup-session: configuration Stripe —', config.problem)
      return json({ ok: false, error: config.code }, 503)
    }

    const { data: doctor, error: doctorErr } = await supabaseAdmin
      .from('doctors').select('id').eq('user_id', user.id).maybeSingle()
    if (doctorErr) {
      console.error('create-card-setup-session: lecture du praticien', doctorErr)
      return json({ ok: false, error: 'internal' }, 500)
    }
    if (!doctor) return json({ ok: false, error: 'not_a_doctor' }, 403)

    const customer = await ensureStripeCustomer(supabaseAdmin, config.secretKey, {
      userId: user.id, email: user.email, log: 'create-card-setup-session',
    })
    if (!customer.ok) return json({ ok: false, error: 'stripe_error' }, 502)

    const appUrl = Deno.env.get('APP_URL') || 'https://banimak.fr'
    const params = buildCardSetupParams({
      customerId: customer.customerId, userId: user.id,
      successUrl: `${appUrl}/dashboard/doctor?carte=succes`,
      cancelUrl: `${appUrl}/dashboard/doctor?carte=annule`,
    })
    const session = await stripePost(config.secretKey, 'checkout/sessions', params)
    if (!session.ok || !session.body.url) {
      console.error('create-card-setup-session: session Stripe', session.status, JSON.stringify(session.body).slice(0, 500))
      return json({ ok: false, error: 'stripe_error' }, 502)
    }
    return json({ ok: true, url: session.body.url })
  } catch (e) {
    console.error('create-card-setup-session', e)
    return json({ ok: false, error: 'internal' }, 500)
  }
})
