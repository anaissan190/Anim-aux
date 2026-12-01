// supabase/functions/sync-card/index.ts
// Recopie dans la base la carte que le praticien vient d'enregistrer chez Stripe (marque, 4
// derniers chiffres, expiration) et la désigne comme carte par défaut de son client Stripe.
// Appelée par le navigateur avec le JWT du praticien, au retour de la page d'enregistrement.
// Les données viennent de Stripe (serveur à serveur), jamais du navigateur : il ne peut donc
// afficher que SA propre carte, telle que Stripe la connaît.
//
// Les anciennes cartes sont détachées — sauf si le praticien a un abonnement : l'une d'elles
// pourrait être celle qui paie son renouvellement.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { checkStripeSecret, extractCard, newestCard } from '../_shared/billing.ts'
import { doctorAlreadySubscribed, stripeGet, stripePost } from '../_shared/billingDb.ts'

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

    const config = checkStripeSecret(Deno.env.toObject())
    if (!config.ok) {
      console.error('sync-card: configuration Stripe —', config.problem)
      return json({ ok: false, error: config.code }, 503)
    }

    const { data: known, error: custErr } = await supabaseAdmin
      .from('billing_customers').select('stripe_customer_id').eq('user_id', user.id).maybeSingle()
    if (custErr) {
      console.error('sync-card: lecture du client', custErr)
      return json({ ok: false, error: 'internal' }, 500)
    }
    if (!known) return json({ ok: false, error: 'card_not_found' }, 404)
    const customerId = known.stripe_customer_id as string

    const listed = await stripeGet(config.secretKey, `customers/${customerId}/payment_methods`,
      new URLSearchParams({ type: 'card', limit: '20' }))
    if (!listed.ok) {
      console.error('sync-card: liste des cartes', listed.status, JSON.stringify(listed.body).slice(0, 500))
      return json({ ok: false, error: 'stripe_error' }, 502)
    }
    const methods = (listed.body.data ?? []) as Array<{ id: string; type: string; created?: number; card?: any }>
    const newest = newestCard(methods)
    const card = extractCard(newest)
    if (!newest || !card) {
      // Plus aucune carte chez Stripe (ou aucune carte bancaire enregistrée) : on efface la copie.
      await supabaseAdmin.from('billing_cards').delete().eq('user_id', user.id)
      return json({ ok: false, error: 'card_not_found' }, 404)
    }

    const { error: saveErr } = await supabaseAdmin.from('billing_cards').upsert({
      user_id: user.id, ...card, updated_at: new Date().toISOString(),
    })
    if (saveErr) {
      console.error('sync-card: enregistrement de la carte', saveErr)
      return json({ ok: false, error: 'internal' }, 500)
    }

    // Carte par défaut du client : c'est elle que Stripe utilisera pour les factures.
    const setDefault = await stripePost(config.secretKey, `customers/${customerId}`,
      new URLSearchParams({ 'invoice_settings[default_payment_method]': card.stripe_payment_method_id }))
    if (!setDefault.ok) {
      console.error('sync-card: carte par défaut', setDefault.status, JSON.stringify(setDefault.body).slice(0, 500))
    }

    // Nettoyage des anciennes cartes, sauf si un abonnement est en jeu.
    const { data: doctor } = await supabaseAdmin
      .from('doctors').select('id, plan').eq('user_id', user.id).maybeSingle()
    const mayDetach = doctor ? !(await doctorAlreadySubscribed(supabaseAdmin, doctor)) : false
    if (mayDetach) {
      for (const m of methods) {
        if (m.id === card.stripe_payment_method_id) continue
        const detached = await stripePost(config.secretKey, `payment_methods/${m.id}/detach`, new URLSearchParams())
        if (!detached.ok) console.error('sync-card: détachement d\'une ancienne carte', detached.status)
      }
    }

    return json({
      ok: true,
      card: { brand: card.brand, last4: card.last4, exp_month: card.exp_month, exp_year: card.exp_year },
    })
  } catch (e) {
    console.error('sync-card', e)
    return json({ ok: false, error: 'internal' }, 500)
  }
})
