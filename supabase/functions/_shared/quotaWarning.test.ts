import { describe, it, expect } from 'vitest'
import { quotaWarningTexts, remainingBookings, escapeHtml } from './quotaWarning'

describe('remainingBookings', () => {
  it('ne descend jamais sous zéro', () => {
    expect(remainingBookings(8, 10)).toBe(2)
    expect(remainingBookings(12, 10)).toBe(0)
  })
})

describe('quotaWarningTexts', () => {
  it('annonce les 2 rendez-vous restants dans le sujet, l\'email et le SMS', () => {
    const t = quotaWarningTexts({ firstName: 'Léa', used: 8, quota: 10 })
    expect(t.remaining).toBe(2)
    expect(t.subject).toBe('Plus que 2 rendez-vous offerts sur Banimak')
    expect(t.html).toContain('8 rendez-vous sur 10')
    expect(t.html).toContain('Bonjour Léa,')
    expect(t.html).toContain('https://banimak.fr/abonnement')
    expect(t.sms).toContain('il ne vous reste que 2 rendez-vous offerts')
  })

  it('met le singulier quand il n\'en reste qu\'un', () => {
    const t = quotaWarningTexts({ used: 9, quota: 10 })
    expect(t.subject).toBe('Plus que 1 rendez-vous offert sur Banimak')
    expect(t.sms).toContain('1 rendez-vous offert.')
    expect(t.html).toContain('Bonjour,')
  })

  it('écrit le SMS sans accents', () => {
    const { sms } = quotaWarningTexts({ firstName: 'Léa', used: 8, quota: 10 })
    expect(sms).toMatch(/^[\x20-\x7E]+$/)
  })

  it('échappe le prénom dans l\'email (champ libre)', () => {
    const t = quotaWarningTexts({ firstName: '<script>x</script>', used: 8, quota: 10 })
    expect(t.html).not.toContain('<script>')
    expect(t.html).toContain('&lt;script&gt;')
  })
})

describe('quotaWarningTexts : carte enregistrée', () => {
  it("invite à enregistrer sa carte (0 € prélevé) tant qu'il n'y en a pas", () => {
    const t = quotaWarningTexts({ used: 8, quota: 10 })
    expect(t.html).toContain('enregistrez dès maintenant votre carte')
    expect(t.html).toContain("rien ne sera prélevé aujourd'hui")
    expect(t.sms).toContain('Enregistrez votre carte')
  })

  it('annonce que le prochain pas tient en un clic quand la carte est déjà là', () => {
    const t = quotaWarningTexts({ used: 8, quota: 10, hasCard: true })
    expect(t.html).toContain('Votre carte est déjà enregistrée')
    expect(t.html).not.toContain('enregistrez dès maintenant')
    expect(t.sms).toContain('un clic suffira')
  })

  it('garde le SMS sans accents dans les deux cas', () => {
    for (const hasCard of [false, true]) {
      expect(quotaWarningTexts({ used: 8, quota: 10, hasCard }).sms).toMatch(/^[\x20-\x7E]+$/)
    }
  })
})

describe('escapeHtml', () => {
  it('neutralise les caractères HTML', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')
  })
})
