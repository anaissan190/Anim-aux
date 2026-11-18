// src/hooks/useData.quota.test.ts — rendez-vous offerts (migration 139)
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createElement } from 'react'
import { createQueryBuilderMock, createSupabaseMock } from '@/test/supabaseMock'

vi.mock('@/lib/supabase', () => ({ supabase: createSupabaseMock() }))

import { supabase } from '@/lib/supabase'
import { useDoctorQuota, useAdminBookingCounts, useAdminSettings, useAdminSetSetting } from './useData'

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return createElement(QueryClientProvider, { client: queryClient }, children)
}

beforeEach(() => { vi.clearAllMocks() })

describe('useDoctorQuota', () => {
  it("lit l'état renvoyé par doctor_quota_state", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { paid: false, used: 7, quota: 10 }, error: null } as any)
    const { result } = renderHook(() => useDoctorQuota('doc-1'), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(supabase.rpc).toHaveBeenCalledWith('doctor_quota_state', { p_doctor_id: 'doc-1' })
    expect(result.current.data).toEqual({ paid: false, used: 7, quota: 10 })
  })

  it('renvoie null (rien à afficher) plutôt que de bloquer sur une réponse illisible', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { used: 'beaucoup' }, error: null } as any)
    const { result } = renderHook(() => useDoctorQuota('doc-1'), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toBeNull()
  })

  it("n'interroge pas la base sans praticien", () => {
    renderHook(() => useDoctorQuota(undefined), { wrapper })
    expect(supabase.rpc).not.toHaveBeenCalled()
  })
})

describe('useAdminBookingCounts', () => {
  it('range les compteurs par praticien', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [{ doctor_id: 'a', used: 3 }, { doctor_id: 'b', used: 10 }], error: null } as any)
    const { result } = renderHook(() => useAdminBookingCounts(), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual({ a: 3, b: 10 })
  })
})

describe('réglage du quota par l\'administration', () => {
  it('lit le quota, 10 par défaut', async () => {
    vi.mocked(supabase.from).mockReturnValue(createQueryBuilderMock({ data: [{ key: 'free_appointment_quota', value: '15' }], error: null }))
    const { result } = renderHook(() => useAdminSettings(), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.bookingQuota).toBe(15)

    vi.mocked(supabase.from).mockReturnValue(createQueryBuilderMock({ data: [], error: null }))
    const second = renderHook(() => useAdminSettings(), { wrapper })
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true))
    expect(second.result.current.data?.bookingQuota).toBe(10)
  })

  it('enregistre le quota via admin_set_setting', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as any)
    const { result } = renderHook(() => useAdminSetSetting(), { wrapper })
    await result.current.mutateAsync({ key: 'free_appointment_quota', value: '12' })
    expect(supabase.rpc).toHaveBeenCalledWith('admin_set_setting', { p_key: 'free_appointment_quota', p_value: '12' })
  })
})
