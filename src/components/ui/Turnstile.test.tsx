import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import Turnstile, { TURNSTILE_FAILED_MESSAGE, TURNSTILE_LOAD_TIMEOUT_MS } from './Turnstile'

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad'

beforeEach(() => {
  document.head.querySelectorAll('script').forEach(s => s.remove())
  delete window.turnstile
  delete window.onTurnstileLoad
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('Turnstile', () => {
  it('ne rend rien sans clé de site configurée', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '')
    const { container } = render(<Turnstile onVerify={vi.fn()} />)
    expect(container.firstChild).toBeNull()
  })

  it('injecte le script Cloudflare une seule fois si window.turnstile n\'est pas encore chargé', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')
    render(<Turnstile onVerify={vi.fn()} />)
    const scripts = document.head.querySelectorAll(`script[src="${SCRIPT_SRC}"]`)
    expect(scripts).toHaveLength(1)
  })

  it('n\'injecte pas de second script si un premier est déjà présent', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')
    render(<Turnstile onVerify={vi.fn()} />)
    render(<Turnstile onVerify={vi.fn()} />)
    const scripts = document.head.querySelectorAll(`script[src="${SCRIPT_SRC}"]`)
    expect(scripts).toHaveLength(1)
  })

  it('appelle directement window.turnstile.render si déjà chargé, avec la bonne sitekey', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')
    const renderWidget = vi.fn<NonNullable<Window['turnstile']>['render']>(() => 'widget-1')
    window.turnstile = { render: renderWidget, remove: vi.fn() }

    const onVerify = vi.fn()
    render(<Turnstile onVerify={onVerify} />)

    expect(renderWidget).toHaveBeenCalledTimes(1)
    const [, options] = renderWidget.mock.calls[0]
    expect(options.sitekey).toBe('test-site-key')
    expect(options.callback).toBe(onVerify)
  })

  it('retire le widget au démontage si le script était déjà chargé', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')
    const removeWidget = vi.fn()
    window.turnstile = { render: vi.fn(() => 'widget-1'), remove: removeWidget }

    const { unmount } = render(<Turnstile onVerify={vi.fn()} />)
    unmount()

    expect(removeWidget).toHaveBeenCalledWith('widget-1')
  })

  it('affiche un message clair quand le script Cloudflare est bloqué, puis relance le chargement avec « Réessayer »', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')
    render(<Turnstile onVerify={vi.fn()} />)
    const script = document.head.querySelector(`script[src="${SCRIPT_SRC}"]`)!
    act(() => { script.dispatchEvent(new Event('error')) })
    expect(screen.getByTestId('turnstile-failed').textContent).toContain(TURNSTILE_FAILED_MESSAGE)
    // La balise en échec est retirée, « Réessayer » en réinjecte une neuve et masque le message.
    expect(document.head.querySelectorAll(`script[src="${SCRIPT_SRC}"]`)).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(document.head.querySelectorAll(`script[src="${SCRIPT_SRC}"]`)).toHaveLength(1)
    expect(screen.queryByTestId('turnstile-failed')).toBeNull()
  })

  it('affiche le message quand le script ne répond pas dans le délai', () => {
    vi.useFakeTimers()
    try {
      vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')
      render(<Turnstile onVerify={vi.fn()} />)
      expect(screen.queryByTestId('turnstile-failed')).toBeNull()
      act(() => { vi.advanceTimersByTime(TURNSTILE_LOAD_TIMEOUT_MS + 100) })
      expect(screen.getByTestId('turnstile-failed')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it("n'affiche aucun message quand le contrôle se charge normalement", () => {
    vi.useFakeTimers()
    try {
      vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')
      window.turnstile = { render: vi.fn(() => 'widget-1'), remove: vi.fn() }
      render(<Turnstile onVerify={vi.fn()} />)
      act(() => { vi.advanceTimersByTime(TURNSTILE_LOAD_TIMEOUT_MS * 2) })
      expect(screen.queryByTestId('turnstile-failed')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("affiche le message quand Cloudflare signale une erreur du contrôle", () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')
    const renderWidget = vi.fn<NonNullable<Window['turnstile']>['render']>(() => 'widget-1')
    window.turnstile = { render: renderWidget, remove: vi.fn() }
    render(<Turnstile onVerify={vi.fn()} />)
    act(() => { renderWidget.mock.calls[0][1]['error-callback']?.() })
    expect(screen.getByTestId('turnstile-failed')).toBeTruthy()
  })
})
