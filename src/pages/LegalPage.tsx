// src/pages/LegalPage.tsx
// CGU + politique de confidentialité, sur une seule page (ancres /cgu et
// /confidentialite) — contenu basé sur la checklist CNIL, informations de
// l'entreprise renseignées (SIRET obtenu le 29/07/2026), en attente de
// relecture par un professionnel du droit avant validation définitive.
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import Navbar from '@/components/ui/Navbar'
import BackButton from '@/components/ui/BackButton'
import { ETHICS_CHARTER_CLAUSES, ETHICS_CHARTER_DISCLAIMER } from '@/lib/ethicsCharter'
import { PLAN_OFFERS, VAT_NOTE } from '@/lib/subscription'
import { CONTACT_EMAIL } from '@/lib/doctorPlan'

export default function LegalPage() {
  const location = useLocation()

  useEffect(() => {
    const id = location.pathname === '/confidentialite' ? 'confidentialite'
      : location.pathname === '/engagement' ? 'engagement'
      : location.pathname === '/mentions-legales' ? 'mentions'
      : 'cgu'
    document.getElementById(id)?.scrollIntoView({ block: 'start' })
  }, [location.pathname])

  // RegisterPage lie ici avec target="_blank" (pour ne pas quitter le
  // formulaire en cours) mais sur mobile/PWA ça dégénère souvent en
  // rechargement complet de page plutôt qu'un vrai nouvel onglet — sans
  // historique SPA, BackButton retombait sur son fallback fixe "/" au lieu
  // de ramener vers l'inscription (repéré par Anaïs le 21/09/2026 : "ça me
  // ramène au départ"). ?from=register (voir RegisterPage.tsx) permet de
  // cibler le bon fallback même après un rechargement complet.
  const fallback = new URLSearchParams(location.search).get('from') === 'register' ? '/register' : '/'

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <div className="max-w-2xl mx-auto px-4 py-8">
        <BackButton fallback={fallback} />

        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800 mb-8">
          Document renseigné avec les informations de l'entreprise — en attente de relecture par un professionnel du droit avant validation définitive.
        </div>

        <h1 id="mentions" className="text-2xl font-bold text-gray-900 mb-1 scroll-mt-24">
          Mentions légales
        </h1>
        <p className="text-sm text-gray-400 mb-8">Conformément à la loi pour la confiance dans l'économie numérique (LCEN).</p>

        <div className="card p-6 space-y-4 mb-10 text-sm text-gray-600 leading-relaxed">
          <p>
            <strong className="text-gray-900">Éditeur du site</strong><br />
            Anaïs SAN BIAGIO, entrepreneur individuelle — SIRET 107 512 907 00018<br />
            169 avenue Vauban, 93190 Livry-Gargan<br />
            Contact : <a href={`mailto:${CONTACT_EMAIL}`} className="text-sage-600 hover:underline">{CONTACT_EMAIL}</a>
          </p>
          <p>
            <strong className="text-gray-900">Directrice de la publication</strong><br />
            Anaïs SAN BIAGIO
          </p>
          <p>
            <strong className="text-gray-900">Hébergement du site</strong><br />
            Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723, États-Unis — vercel.com
          </p>
          <p>
            <strong className="text-gray-900">Hébergement des données</strong><br />
            Supabase Inc. — base de données hébergée dans l'Union européenne (Francfort, Allemagne) — supabase.com
          </p>
          <p>
            Banimak est une plateforme de mise en relation : les praticiens inscrits exercent sous leur propre responsabilité, voir les Conditions Générales d'Utilisation ci-dessous.
          </p>
        </div>

        <h1 id="cgu" className="text-2xl font-bold text-gray-900 mb-1 scroll-mt-24">
          Conditions Générales d'Utilisation
        </h1>
        <p className="text-sm text-gray-400 mb-8">Dernière mise à jour : 5 octobre 2026</p>

        <div className="card p-6 space-y-6 mb-10">
          <section>
            <h2 className="font-semibold text-gray-900 mb-2">1. Objet</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Les présentes Conditions Générales d'Utilisation (ci-après « CGU ») ont pour objet de définir les modalités et conditions d'utilisation de la plateforme Banimak (ci-après « la Plateforme »), accessible à l'adresse banimak.fr, éditée par Anaïs SAN BIAGIO, entrepreneur individuel, dont le siège est situé 169 avenue Vauban, 93190 Livry-Gargan, immatriculée sous le SIRET 107 512 907 00018.
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              Banimak est une plateforme de mise en relation entre propriétaires d'animaux et praticiens du secteur animalier (vétérinaires, ostéopathes, toiletteurs, éducateurs canins, et autres professions listées sur la Plateforme), permettant la recherche de praticiens, la prise de rendez-vous en ligne et le suivi du dossier de santé des animaux.
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              Toute utilisation de la Plateforme implique l'acceptation pleine et entière des présentes CGU.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">2. Rôle d'Banimak</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Banimak est un intermédiaire technique de mise en relation. <strong>Banimak n'est pas praticien, ne dispense aucun soin, conseil médical ou vétérinaire, et n'intervient pas dans la relation contractuelle entre le propriétaire de l'animal et le praticien choisi.</strong>
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              Chaque praticien inscrit sur la Plateforme est seul responsable de la qualité, de la conformité réglementaire et de l'exécution des prestations qu'il propose, ainsi que des informations qu'il renseigne sur son profil (qualifications, tarifs, disponibilités).
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              Banimak ne garantit pas la disponibilité effective d'un praticien, ni l'exactitude des informations qu'il publie, mais met en place des mécanismes raisonnables de vérification et de signalement (article 6).
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">3. Accès à la Plateforme et création de compte</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              L'accès à la Plateforme est ouvert à toute personne physique majeure. La création d'un compte nécessite la fourniture d'informations exactes et à jour.
            </p>
            <ul className="text-sm text-gray-600 leading-relaxed mt-2 list-disc list-inside space-y-1">
              <li><strong>Propriétaire d'animal (patient)</strong> — recherche de praticiens, prise de rendez-vous, gestion du dossier de santé de ses animaux.</li>
              <li><strong>Praticien</strong> — gestion d'un agenda, de tarifs, d'une patientèle, éventuellement au sein d'un cabinet.</li>
              <li><strong>Secrétariat</strong> — accès accordé par un praticien à un membre de son équipe, restreint aux informations du cabinet.</li>
            </ul>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              Chaque utilisateur est responsable de la confidentialité de ses identifiants et de toute activité effectuée depuis son compte.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">4. Prise de rendez-vous</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              La prise de rendez-vous via la Plateforme constitue un engagement entre le propriétaire de l'animal et le praticien concerné. Les conditions d'annulation, de retard ou d'absence sont celles définies par le praticien ; Banimak ne s'interpose pas dans ces relations, sauf en cas de manquement aux présentes CGU.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">5. Contenus publiés par les utilisateurs</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Les utilisateurs peuvent publier des contenus : avis, messages, documents relatifs à la santé d'un animal, photos. Chaque utilisateur reste responsable des contenus qu'il publie et garantit qu'ils ne portent atteinte à aucun droit de tiers, ne sont ni diffamatoires, ni trompeurs, ni contraires à l'ordre public.
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              Les avis doivent refléter une expérience réelle avec le praticien concerné. Tout avis frauduleux ou dénigrant sans fondement pourra être retiré.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">6. Signalement et modération</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Tout utilisateur peut signaler un contenu, un profil ou un comportement contraire aux présentes CGU via le bouton « Signaler » disponible sous chaque avis et sur chaque fiche praticien, examiné par l'équipe de modération d'Banimak. Banimak se réserve le droit de suspendre ou supprimer tout compte ou contenu en cas de manquement manifeste.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">7. Abonnement des praticiens</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              L'inscription, la présence d'une fiche dans la recherche et la consultation des avis sont gratuites. Les fonctionnalités de gestion de l'activité (réservation en ligne, agenda et rappels, messagerie avec les patients, dossiers des animaux, statistiques) sont offertes pour les premiers rendez-vous pris via l'application, puis réservées aux praticiens abonnés. Les patients ne paient jamais Banimak.
            </p>
            <ul className="text-sm text-gray-600 leading-relaxed mt-2 list-disc list-inside space-y-1">
              <li><strong>Abonnement individuel</strong> — {PLAN_OFFERS.pro.priceHt} € par mois.</li>
              <li><strong>Abonnement cabinet</strong> — {PLAN_OFFERS.cabinet.priceHt} € par mois, pour un cabinet comptant jusqu'à 5 praticiens. Les accès de secrétariat ne sont pas comptés. L'abonnement est souscrit et géré par le créateur du cabinet. Au-delà de 5 praticiens, une offre sur mesure est étudiée au cas par cas : une demande de devis se fait depuis la page « Mon abonnement » ou par email à {CONTACT_EMAIL}.</li>
            </ul>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              <strong>Prix et taxes.</strong> Les prix sont ceux payés par l'abonné : {VAT_NOTE}. Si Banimak devient redevable de la TVA (dépassement du seuil de la franchise), elle s'ajoutera au prix à compter de la date où elle est due, après information de l'abonné par email. Banimak peut modifier ses tarifs ; toute modification ne s'applique qu'aux périodes suivant l'information donnée à l'abonné par email, qui peut résilier avant son application.
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              <strong>Souscription et paiement.</strong> L'abonnement n'est proposé qu'une fois le dossier du praticien validé par Banimak : aucun paiement n'est demandé avant cette validation. Le praticien peut toutefois enregistrer sa carte bancaire dès son inscription : aucun prélèvement n'a lieu à l'enregistrement, et la carte n'est débitée que lorsque le praticien lance lui-même son abonnement. Il est payé par carte bancaire, mensuellement et à l'avance, via le prestataire de paiement Stripe ; Banimak ne voit ni ne conserve le numéro complet de la carte. L'abonnement démarre à la confirmation du paiement et se renouvelle automatiquement chaque mois jusqu'à sa résiliation. Les factures sont disponibles depuis la page « Mon abonnement ».
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              <strong>Résiliation.</strong> L'abonné peut résilier à tout moment depuis la page « Mon abonnement ». La résiliation prend effet à la fin de la période déjà payée : les fonctionnalités restent accessibles jusqu'à cette date, puis le compte revient à l'offre gratuite. Aucune période commencée n'est remboursée au prorata.
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              <strong>Défaut de paiement.</strong> En cas d'échec de paiement, l'abonné est invité à mettre à jour sa carte. À défaut de régularisation, l'abonnement est interrompu et le compte revient à l'offre gratuite. Les données du praticien sont conservées.
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              <strong>Professionnels.</strong> L'abonnement est destiné à un usage strictement professionnel : le droit de rétractation prévu pour les consommateurs ne s'applique pas.
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              <strong>Offre gratuite.</strong> Chaque praticien bénéficie gratuitement de toutes les fonctionnalités pour ses premiers rendez-vous pris via l'application (les rendez-vous annulés ne sont pas comptés). Une fois ce nombre atteint, et tant qu'il n'est pas abonné, sa fiche reste visible avec ses avis et ses coordonnées et il peut répondre aux messages déjà reçus, mais la réservation en ligne, la liste d'attente, l'agenda, les dossiers des animaux et les statistiques ne sont plus disponibles, et les patients ne peuvent plus lui écrire. Les rendez-vous déjà pris restent valides.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">8. Suppression de compte</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Tout utilisateur peut supprimer définitivement son compte et l'ensemble des données associées directement depuis son espace, à tout moment. Cette suppression est irréversible. Un abonnement en cours doit d'abord être résilié : la suppression devient possible dès que la résiliation est enregistrée.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">9. Responsabilité et disponibilité du service</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Banimak met en œuvre les moyens raisonnables pour assurer l'accès et le bon fonctionnement de la Plateforme, sans garantie de continuité absolue. Banimak ne saurait être tenu responsable des dommages résultant de l'utilisation de la Plateforme, ni des actes ou omissions des praticiens ou des autres utilisateurs.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">10. Évolution des CGU</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Banimak se réserve le droit de modifier les présentes CGU à tout moment. Les utilisateurs seront informés de toute modification substantielle par email. La poursuite de l'utilisation après modification vaut acceptation des nouvelles CGU.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">11. Droit applicable</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Les présentes CGU sont soumises au droit français. En cas de litige, une solution amiable sera recherchée en priorité ; à défaut, les tribunaux français compétents seront saisis.
            </p>
          </section>
        </div>

        <h1 id="confidentialite" className="text-2xl font-bold text-gray-900 mb-1 scroll-mt-24">
          Politique de confidentialité
        </h1>
        <p className="text-sm text-gray-400 mb-8">Établie conformément au RGPD et à la loi Informatique et Libertés.</p>

        <div className="card p-6 space-y-6">
          <section>
            <h2 className="font-semibold text-gray-900 mb-2">1. Responsable du traitement</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Le responsable du traitement des données à caractère personnel collectées sur Banimak est Anaïs SAN BIAGIO (entrepreneur individuel, SIRET 107 512 907 00018), 169 avenue Vauban, 93190 Livry-Gargan, contactable à {CONTACT_EMAIL}.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">2. Données collectées</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-gray-600">
                <thead>
                  <tr className="text-left text-xs text-gray-400 uppercase tracking-wide border-b border-gray-100">
                    <th className="py-2 pr-3 font-medium">Catégorie</th>
                    <th className="py-2 pr-3 font-medium">Données</th>
                    <th className="py-2 font-medium">Finalité</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Compte', 'Email, mot de passe (chiffré), rôle', 'Authentification, accès au service'],
                    ['Profil', "Nom, prénom, téléphone, photo, adresse, contact d'urgence", 'Identification, mise en relation'],
                    ['Profil praticien', 'Spécialité, n° RPPS, bio, tarifs, adresse pro., géolocalisation', 'Référencement, recherche'],
                    ['Animaux', 'Nom, espèce, race, naissance, poids, photo, identification', "Suivi du dossier de l'animal"],
                    ['Santé animale', 'Vaccins, poids, actes de soin, documents', 'Suivi médical, partagé avec le praticien consulté'],
                    ['Rendez-vous', 'Date, motif, statut', 'Gestion des rendez-vous'],
                    ['Échanges', 'Messages, avis', "Communication, retour d'expérience"],
                    ['Demande de devis', "Nom du cabinet, ville, nombre de praticiens et de secrétaires, téléphone et message (facultatifs), email du compte", 'Répondre à une demande de devis « grand cabinet »'],
                    ['Abonnement', "Identifiant client Stripe, état et dates de l'abonnement, et, pour une carte enregistrée, sa marque, ses 4 derniers chiffres et sa date d'expiration ; le numéro complet reste chez Stripe", 'Gestion et facturation de l’abonnement'],
                  ].map(([cat, data, purpose]) => (
                    <tr key={cat} className="border-b border-gray-50 last:border-0 align-top">
                      <td className="py-2 pr-3 font-medium text-gray-800 whitespace-nowrap">{cat}</td>
                      <td className="py-2 pr-3">{data}</td>
                      <td className="py-2">{purpose}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-gray-600 leading-relaxed mt-3">
              Ces données concernent des animaux, non des personnes physiques, et ne sont donc pas des « données de santé » au sens strict du RGPD (article 9). Elles restent traitées avec la même rigueur, car associées à des données personnelles identifiantes (le propriétaire).
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">3. Base légale et finalités</h2>
            <ul className="text-sm text-gray-600 leading-relaxed list-disc list-inside space-y-1">
              <li><strong>Exécution du contrat</strong> — création de compte, prise de rendez-vous, dossier de santé animal.</li>
              <li><strong>Intérêt légitime</strong> — amélioration du service, prévention de la fraude.</li>
            </ul>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">4. Destinataires des données</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Les données d'un utilisateur ne sont accessibles qu'à : l'utilisateur lui-même ; le ou les praticiens avec lesquels un rendez-vous maintenu (confirmé ou terminé) existe, pour le dossier de l'animal concerné, tant que ce rendez-vous date de moins d'un an — l'accès est retiré en cas d'annulation d'un premier rendez-vous, ou après un an sans nouveau rendez-vous ; un praticien à qui le propriétaire a accepté de transmettre le dossier, pour cet animal uniquement ; les membres d'un même cabinet, pour le suivi partagé de la patientèle ; le personnel d'Banimak en cas de nécessité.
            </p>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              Les données ne sont ni vendues, ni louées, ni utilisées à des fins publicitaires par des tiers.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">5. Sous-traitants techniques</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Banimak fait appel à : <strong>Supabase</strong> (base de données, authentification, stockage des fichiers — hébergé dans l'Union européenne, région Frankfurt) ; <strong>Vercel</strong> (hébergement du site — États-Unis) ; <strong>Stripe</strong> (paiement des abonnements des praticiens — reçoit les données de carte, le nom, l'adresse de facturation et l'email du praticien abonné ; Banimak ne conserve que l'identifiant client Stripe, l'état de l'abonnement et, pour une carte enregistrée, sa marque, ses 4 derniers chiffres et sa date d'expiration) ; <strong>Resend</strong> (envoi des emails — société américaine) ; <strong>OVH</strong> (envoi des SMS de rendez-vous — société française, reçoit le numéro de téléphone et le texte du message) ; <strong>Cloudflare</strong> (protection anti-robots « Turnstile » aux formulaires de connexion et d'inscription — reçoit des informations techniques du navigateur dont l'adresse IP) ; <strong>Sentry</strong> (suivi des erreurs techniques — société américaine, reçoit des informations techniques sur l'erreur et l'appareil) ; <strong>CARTO</strong> et <strong>OpenStreetMap</strong> (fonds de carte — reçoivent l'adresse IP du visiteur lors de l'affichage d'une carte) ; et l'<strong>API Adresse</strong> du service public français (localisation des adresses de cabinets, qui ne reçoit que l'adresse saisie). Ces prestataires agissent comme sous-traitants au sens du RGPD ; les transferts hors Union européenne s'appuient sur les garanties prévues par le RGPD (clauses contractuelles types ou décision d'adéquation).
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">6. Durée de conservation</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Les données sont conservées pendant toute la durée d'utilisation du compte. En cas de suppression du compte, les données sont supprimées immédiatement et de façon irréversible.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">7. Sécurité</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              Chaque utilisateur ne peut techniquement accéder qu'aux données qui le concernent ou pour lesquelles il dispose d'une autorisation explicite. Les mots de passe ne sont jamais stockés en clair.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">8. Droits des utilisateurs</h2>
            <ul className="text-sm text-gray-600 leading-relaxed list-disc list-inside space-y-1">
              <li><strong>Droit d'accès</strong> — obtenir une copie des données le concernant.</li>
              <li><strong>Droit de rectification</strong> — corriger des données inexactes, depuis son profil.</li>
              <li><strong>Droit à l'effacement</strong> — suppression du compte, disponible depuis la Plateforme.</li>
              <li><strong>Droit à la portabilité</strong> — recevoir ses données dans un format structuré.</li>
              <li><strong>Droit d'opposition et de limitation</strong> du traitement.</li>
            </ul>
            <p className="text-sm text-gray-600 leading-relaxed mt-2">
              Ces droits peuvent être exercés en écrivant à {CONTACT_EMAIL}. En cas de réponse insatisfaisante, réclamation possible auprès de la CNIL (www.cnil.fr).
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">9. Cookies et traceurs</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              La Plateforme utilise uniquement un stockage technique nécessaire au fonctionnement du service : maintien de la session de connexion, préférences d'affichage, et services techniques de sécurité et de fiabilité (protection anti-robots, suivi des erreurs, fonds de carte). Aucun outil de mesure d'audience ni traceur publicitaire n'est utilisé à ce jour ; aucun consentement n'est donc requis pour ces usages strictement nécessaires.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-gray-900 mb-2">10. Mineurs</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              La Plateforme n'est pas destinée aux personnes mineures. La création de compte est réservée aux personnes majeures.
            </p>
          </section>
        </div>

        <h1 id="engagement" className="text-2xl font-bold text-gray-900 mb-1 scroll-mt-24">
          Engagement bien-être animal
        </h1>
        <p className="text-sm text-gray-400 mb-8">Accepté par tout praticien à l'inscription sur Banimak.</p>

        <div className="card p-6 space-y-4">
          <p className="text-sm text-gray-600 leading-relaxed">
            En rejoignant Banimak, chaque praticien s'engage à :
          </p>
          <ol className="text-sm text-gray-600 leading-relaxed list-decimal list-inside space-y-2">
            {ETHICS_CHARTER_CLAUSES.map(clause => <li key={clause}>{clause}</li>)}
          </ol>
          <p className="text-xs text-gray-400 leading-relaxed italic pt-2 border-t border-gray-100">
            {ETHICS_CHARTER_DISCLAIMER}
          </p>
        </div>
      </div>
    </div>
  )
}
