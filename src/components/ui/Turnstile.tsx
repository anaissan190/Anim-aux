// src/components/ui/Turnstile.tsx
import { useEffect, useRef, useState } from 'react'

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: {
        sitekey: string
        callback: (token: string) => void
        'expired-callback'?: () => void
        'error-callback'?: () => void
      }) => string
      remove: (widgetId: string) => void
    }
    onTurnstileLoad?: () => void
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad'

// Message affiché quand le contrôle de sécurité ne peut pas s'afficher (script bloqué par un
// bloqueur de publicités ou le réseau, ou erreur de Cloudflare) : sans lui, la personne voit un
// formulaire dont le bouton ne fait rien, sans comprendre pourquoi (03/12/2026).
export const TURNSTILE_FAILED_MESSAGE =
  "Le contrôle de sécurité n'a pas pu s'afficher. Désactivez votre bloqueur de publicités pour ce site, vérifiez votre connexion, puis réessayez."
// Au-delà, le script Cloudflare est considéré comme bloqué ou injoignable.
export const TURNSTILE_LOAD_TIMEOUT_MS = 10_000

export default function Turnstile({ onVerify, onExpire }: { onVerify: (token: string) => void; onExpire?: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const [failed, setFailed] = useState(false)
  // Incrémenté par « Réessayer » : relance tout le chargement du contrôle.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY
    if (!siteKey || !containerRef.current) return
    setFailed(false)
    let loadTimer: ReturnType<typeof setTimeout> | undefined

    function renderWidget() {
      clearTimeout(loadTimer)
      if (!containerRef.current || !window.turnstile) return
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        callback: onVerify,
        'expired-callback': onExpire,
        'error-callback': () => setFailed(true),
      })
    }

    if (window.turnstile) {
      renderWidget()
    } else {
      window.onTurnstileLoad = renderWidget
      let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`)
      if (!script) {
        script = document.createElement('script')
        script.src = SCRIPT_SRC
        script.async = true
        document.head.appendChild(script)
      }
      // Script bloqué (bloqueur de publicités, réseau) : erreur immédiate ou silence prolongé.
      // On retire la balise en échec pour que « Réessayer » puisse la recharger.
      const failedScript = script
      failedScript.addEventListener('error', () => { failedScript.remove(); setFailed(true) })
      loadTimer = setTimeout(() => { if (!window.turnstile) { failedScript.remove(); setFailed(true) } }, TURNSTILE_LOAD_TIMEOUT_MS)
    }

    return () => {
      clearTimeout(loadTimer)
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY
  if (!siteKey) return null

  return (
    <div>
      <div ref={containerRef} />
      {failed && (
        <div role="alert" data-testid="turnstile-failed" className="bg-amber-50 border border-amber-200 text-amber-800 text-sm px-4 py-3 rounded-xl">
          <p>{TURNSTILE_FAILED_MESSAGE}</p>
          <button type="button" onClick={() => setAttempt(a => a + 1)} className="mt-2 font-medium underline">
            Réessayer
          </button>
        </div>
      )}
    </div>
  )
}
