import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import OnboardingSteps from './OnboardingSteps'

const states = () => screen.getAllByRole('listitem').map(li => li.getAttribute('data-state'))

describe('OnboardingSteps', () => {
  it('montre Compte, Documents et Carte (0 €), les documents étant en cours au départ', () => {
    render(<OnboardingSteps hasDocument={false} hasCard={false} showCard />)
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByText(/Carte \(0 €\)/)).toBeInTheDocument()
    expect(states()).toEqual(['done', 'current', 'todo'])
  })

  it('passe à la carte une fois les documents déposés', () => {
    render(<OnboardingSteps hasDocument hasCard={false} showCard />)
    expect(states()).toEqual(['done', 'done', 'current'])
    expect(screen.getAllByRole('listitem')[2].getAttribute('aria-current')).toBe('step')
  })

  it("tout est fait avec les documents et la carte", () => {
    render(<OnboardingSteps hasDocument hasCard showCard />)
    expect(states()).toEqual(['done', 'done', 'done'])
  })

  it("sans l'étape carte (application native, pré-lancement) : seulement deux étapes", () => {
    render(<OnboardingSteps hasDocument={false} hasCard={false} showCard={false} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByText(/Carte/)).toBeNull()
  })
})
