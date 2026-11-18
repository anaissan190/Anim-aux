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
    expect(t.subject).toBe('Plus que 2 rendez-vous offerts sur Animéaux')
    expect(t.html).toContain('8 rendez-vous sur 10')
    expect(t.html).toContain('Bonjour Léa,')
    expect(t.html).toContain('https://monanimeaux.fr/abonnement')
    expect(t.sms).toContain('il ne vous reste que 2 rendez-vous offerts')
  })

  it('met le singulier quand il n\'en reste qu\'un', () => {
    const t = quotaWarningTexts({ used: 9, quota: 10 })
    expect(t.subject).toBe('Plus que 1 rendez-vous offert sur Animéaux')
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

describe('escapeHtml', () => {
  it('neutralise les caractères HTML', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')
  })
})
