import { EvmConnectorNames } from '@pancakeswap/ui-wallets'
import { useEffect, useMemo, useState } from 'react'
import { useAccount } from 'wagmi'

const hasPhantomFlag = (provider: unknown): boolean => {
  const candidate = provider as
    | {
        isPhantom?: boolean
        provider?: { isPhantom?: boolean }
        providers?: Array<{ isPhantom?: boolean }>
      }
    | undefined

  if (!candidate) {
    return false
  }

  if (candidate.isPhantom || candidate.provider?.isPhantom) {
    return true
  }

  if (Array.isArray(candidate.providers) && candidate.providers.some((p) => p?.isPhantom)) {
    return true
  }

  return false
}

export default function useIsPhantomConnector(): boolean {
  const { connector } = useAccount()
  const [isPhantomByProvider, setIsPhantomByProvider] = useState(false)

  useEffect(() => {
    let cancelled = false

    const detect = async () => {
      if (!connector || typeof connector.getProvider !== 'function') {
        if (!cancelled) {
          setIsPhantomByProvider(false)
        }
        return
      }

      try {
        const provider = await connector.getProvider()
        if (!cancelled) {
          setIsPhantomByProvider(hasPhantomFlag(provider))
        }
      } catch {
        if (!cancelled) {
          setIsPhantomByProvider(false)
        }
      }
    }

    detect()
    return () => {
      cancelled = true
    }
  }, [connector])

  return useMemo(() => {
    const byId = connector?.id === EvmConnectorNames.Phantom
    const byName = Boolean(connector?.name?.toLowerCase().includes('phantom'))
    return byId || byName || isPhantomByProvider
  }, [connector?.id, connector?.name, isPhantomByProvider])
}
