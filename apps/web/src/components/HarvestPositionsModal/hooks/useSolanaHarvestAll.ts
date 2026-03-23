import { useCallback } from 'react'
import { useSetAtom } from 'jotai'
import { useSolanaClmmHarvestAllRewards, type SolanaHarvestTarget } from 'hooks/solana/useSolanaClmmHarvestAllRewards'

import { HarvestTxStatus, setHarvestStatusAtom, solanaHarvestingAtom } from '../state/atoms'

export type { SolanaHarvestTarget }

type StatusUpdate = { key: string; status: HarvestTxStatus; hash?: string; error?: string }

function applyBatchPending(setStatus: (u: StatusUpdate) => void, rowKeys: string[]) {
  for (const key of rowKeys) {
    setStatus({ key, status: HarvestTxStatus.Pending })
  }
}

function applyBatchSuccess(setStatus: (u: StatusUpdate) => void, rowKeys: string[]) {
  for (const key of rowKeys) {
    setStatus({ key, status: HarvestTxStatus.Success })
  }
}

function applyBatchFailed(setStatus: (u: StatusUpdate) => void, rowKeys: string[], error: string) {
  for (const key of rowKeys) {
    setStatus({ key, status: HarvestTxStatus.Failed, error })
  }
}

export function useSolanaHarvestAll(targets: SolanaHarvestTarget[]) {
  const { executeHarvestAll } = useSolanaClmmHarvestAllRewards()
  const setStatus = useSetAtom(setHarvestStatusAtom)
  const setHarvesting = useSetAtom(solanaHarvestingAtom)

  const runHarvestBatch = useCallback(async () => {
    const rowKeys = targets.map((t) => t.key)
    applyBatchPending(setStatus, rowKeys)
    try {
      await executeHarvestAll(targets)
      applyBatchSuccess(setStatus, rowKeys)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Harvest failed'
      applyBatchFailed(setStatus, rowKeys, message)
    }
  }, [targets, executeHarvestAll, setStatus])

  const harvestAll = useCallback(async () => {
    if (targets.length === 0) return
    setHarvesting(true)
    try {
      await runHarvestBatch()
    } finally {
      setHarvesting(false)
    }
  }, [targets, runHarvestBatch, setHarvesting])

  const retryFailed = useCallback(async () => {
    if (targets.length === 0) return
    setHarvesting(true)
    try {
      await runHarvestBatch()
    } finally {
      setHarvesting(false)
    }
  }, [targets, runHarvestBatch, setHarvesting])

  return {
    harvestAll,
    retryFailed,
    /** Logical “harvest all” action (SDK may still split into multiple signed txs). */
    txCount: 1,
  }
}
