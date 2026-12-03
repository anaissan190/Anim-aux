import { describe, it, expect } from 'vitest'
import { verificationResultTexts, escapeHtml, DASHBOARD_URL, VERIFICATION_URL, CONTACT_EMAIL } from './verificationResult'

describe('verificationResultTexts — dossier validé', () => {
  const t = verificationResultTexts({ firstName: 'Léa', approved: true })
  it("annonce que le profil est vérifié, salue par le prénom et renvoie vers l'espace praticien", () => {
    expect(t.subject).toBe('Votre profil est vérifié sur Banimak')
    expect(t.html).toContain('Bonjour Léa,')
    expect(t.html).toContain('votre profil praticien est désormais vérifié')
    expect(t.html).toContain(`href="${DASHBOARD_URL}"`)
  })
  it("explique la visibilité en recherche (interrupteur) et invite à renseigner les disponibilités", () => {
    expect(t.html).toContain('Apparaître dans la recherche')
    expect(t.html).toContain('disponibilités')
  })
  it("ne parle d'aucun motif de refus", () => {
    expect(t.html).not.toContain('Motif')
    expect(t.html).not.toContain('Redéposer')
  })
})

describe('verificationResultTexts — dossier refusé', () => {
  it('reprend le motif de l\'administration, protégé contre le HTML', () => {
    const t = verificationResultTexts({ firstName: 'Karim', approved: false, reason: 'Diplôme illisible <b>& flou</b>' })
    expect(t.subject).toBe("Vos documents n'ont pas pu être validés sur Banimak")
    expect(t.html).toContain('Motif :')
    expect(t.html).toContain('Diplôme illisible &lt;b&gt;&amp; flou&lt;/b&gt;')
    expect(t.html).not.toContain('<b>& flou')
  })
  it("dit comment redéposer les documents (lien vers « Abonnement et vérification ») et où écrire", () => {
    const t = verificationResultTexts({ approved: false, reason: 'Pièce manquante' })
    expect(t.html).toContain(`href="${VERIFICATION_URL}"`)
    expect(VERIFICATION_URL).toContain('tab=profil&section=abonnement')
    expect(t.html).toContain(CONTACT_EMAIL)
  })
  it("n'affiche pas de bloc « Motif » quand l'administration n'en a pas saisi (vide ou espaces)", () => {
    expect(verificationResultTexts({ approved: false }).html).not.toContain('Motif')
    expect(verificationResultTexts({ approved: false, reason: '   ' }).html).not.toContain('Motif')
    expect(verificationResultTexts({ approved: false, reason: null }).html).not.toContain('Motif')
  })
})

describe('salutation', () => {
  it('reste neutre sans prénom et protège un prénom contenant du HTML', () => {
    expect(verificationResultTexts({ approved: true }).html).toContain('Bonjour,')
    expect(verificationResultTexts({ firstName: '  ', approved: true }).html).toContain('Bonjour,')
    expect(verificationResultTexts({ firstName: '<i>Zoé</i>', approved: true }).html).toContain('Bonjour &lt;i&gt;Zoé&lt;/i&gt;,')
  })
})

describe('escapeHtml', () => {
  it('échappe & < > " \'', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
  })
})
