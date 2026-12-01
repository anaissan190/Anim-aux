// src/components/doctor/OnboardingSteps.tsx
// Les trois étapes de l'inscription d'un praticien : Compte, Documents, Carte (facultative, 0 €).
// Affiché sur l'écran « en attente de validation ». La carte n'est pas montrée dans l'application native
// (aucun écran de paiement) ni pendant le pré-lancement.
import { onboardingSteps, type StepState } from '@/lib/cardOnFile'

const DOT: Record<StepState, string> = {
  done: 'bg-sage-600 text-lime',
  current: 'bg-white border-2 border-sage-600 text-sage-700',
  todo: 'bg-sage-100 text-sage-700',
}

export default function OnboardingSteps({ hasDocument, hasCard, showCard }: { hasDocument: boolean; hasCard: boolean; showCard: boolean }) {
  const steps = onboardingSteps({ hasDocument, hasCard }).filter(s => showCard || s.id !== 'card')
  return (
    <ol className="flex items-center gap-2 mb-6 text-xs text-gray-600" aria-label="Étapes de l'inscription" data-testid="onboarding-steps">
      {steps.map((s, i) => (
        <li key={s.id} className="flex items-center gap-2 flex-1 last:flex-none" aria-current={s.state === 'current' ? 'step' : undefined} data-state={s.state}>
          <span className={`h-6 w-6 rounded-full inline-flex items-center justify-center text-[11px] font-medium ${DOT[s.state]}`} aria-hidden="true">
            {s.state === 'done' ? '✓' : i + 1}
          </span>
          <span className={s.state === 'current' ? 'font-medium text-gray-900' : ''}>
            {s.label}{s.id === 'card' ? ' (0 €)' : ''}
            <span className="sr-only">{s.state === 'done' ? ' : fait' : s.state === 'current' ? ' : en cours' : ' : à faire'}</span>
          </span>
          {i < steps.length - 1 && <span className="h-px flex-1 bg-sage-200" aria-hidden="true" />}
        </li>
      ))}
    </ol>
  )
}
