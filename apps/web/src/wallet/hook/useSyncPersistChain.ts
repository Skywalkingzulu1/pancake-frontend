import { useRouter } from 'next/router'
import { allCasesNameToChainId } from '@pancakeswap/chains'
import { useActiveChainIdRef } from 'hooks/useAccountActiveChain'
import { useEffect } from 'react'
import { useSwitchNetworkV2 } from './useSwitchNetworkV2'

let switchPromise: Promise<boolean> | null = null
let resolvedChainId: number | null = null
let previousInternalPath: string | null = null

export const useSyncPersistChain = () => {
  const router = useRouter()
  const { query } = router
  const chain = (query.chain || '') as string
  const persistChain = query.persistChain ? String(query.persistChain) : null
  const { switchNetwork } = useSwitchNetworkV2()
  const activeChainIdRef = useActiveChainIdRef()
  const targetChainId = chain ? allCasesNameToChainId[chain] : null
  const shouldSync = !!targetChainId && !!persistChain && resolvedChainId !== targetChainId

  useEffect(() => {
    const handleRouteChangeComplete = () => {
      if (!router.query.persistChain) {
        previousInternalPath = router.pathname
      }
    }
    router.events.on('routeChangeComplete', handleRouteChangeComplete)
    return () => router.events.off('routeChangeComplete', handleRouteChangeComplete)
  }, [router])

  if (shouldSync) {
    if (!switchPromise) {
      switchPromise = switchNetwork(targetChainId).then((result) => {
        switchPromise = null
        const alreadyOnCorrectChain = activeChainIdRef.current === targetChainId
        if (!result && !alreadyOnCorrectChain) {
          setTimeout(() => {
            if (previousInternalPath) {
              router.replace(previousInternalPath)
            } else {
              router.replace('/')
            }
          }, 0)
        } else {
          resolvedChainId = targetChainId
        }
        return result
      })
    }
    throw switchPromise
  }

  return null
}
