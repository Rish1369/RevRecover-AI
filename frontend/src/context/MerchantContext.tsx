import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, type ActiveMerchant } from '../api/client'

interface MerchantContextValue {
  merchant: ActiveMerchant | null
  merchantId: string
  loading: boolean
  error: string | null
  refreshTrigger: number
  triggerRefresh: () => void
  reloadMerchant: () => void
  simulateOpen: boolean
  openSimulateModal: () => void
  closeSimulateModal: () => void
}

const MerchantContext = createContext<MerchantContextValue | undefined>(undefined)

export function MerchantProvider({ children }: { children: ReactNode }) {
  const [merchant, setMerchant] = useState<ActiveMerchant | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshTrigger, setRefreshTrigger] = useState(0)
  const [simulateOpen, setSimulateOpen] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    setError(null)
    api.merchants
      .active()
      .then((data) => setMerchant(data))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const triggerRefresh = useCallback(() => {
    setRefreshTrigger((n) => n + 1)
  }, [])

  return (
    <MerchantContext.Provider
      value={{
        merchant,
        merchantId: merchant?.merchant_id ?? '',
        loading,
        error,
        refreshTrigger,
        triggerRefresh,
        reloadMerchant: load,
        simulateOpen,
        openSimulateModal: () => setSimulateOpen(true),
        closeSimulateModal: () => setSimulateOpen(false),
      }}
    >
      {children}
    </MerchantContext.Provider>
  )
}

export function useMerchant() {
  const ctx = useContext(MerchantContext)
  if (!ctx) throw new Error('useMerchant must be used inside MerchantProvider')
  return ctx
}
