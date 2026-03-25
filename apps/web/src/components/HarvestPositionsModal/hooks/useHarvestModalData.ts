import { Protocol, fetchAllUniversalFarmsMap, type BCakeWrapperFarmConfig } from '@pancakeswap/farms'
import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo } from 'react'
import { useAccount } from 'wagmi'
import BigNumber from 'bignumber.js'
import { isSolana } from '@pancakeswap/chains'
import { useQuery } from '@tanstack/react-query'
import { Address } from 'viem'
import dayjs from 'dayjs'
import { getTokenByAddress } from '@pancakeswap/tokens'

import { useActiveChainId } from 'hooks/useActiveChainId'
import { useCakePrice } from 'hooks/useCakePrice'
import { usePoolFarmRewardsFormAPI } from 'hooks/infinity/useFarmReward'
import { useStakedPositionsByUser } from 'state/farmsV3/hooks'
import {
  useAccountInfinityCLPositions,
  useAccountInfinityBinPositions,
  useAccountV3Positions,
  useAccountV2LpDetails,
  useAccountStableLpDetails,
} from 'state/farmsV4/state/accountPositions/hooks'
import { useAccountInfinityStablePositions } from 'state/farmsV4/state/accountPositions/hooks/useAccountInfinityStablePositions'
import type {
  PositionDetail,
  V2LPDetail,
  StableLPDetail,
  InfinityCLPositionDetail,
  InfinityBinPositionDetail,
} from 'state/farmsV4/state/accountPositions/type'
import type { V2PoolInfo, StablePoolInfo } from 'state/farmsV4/state/type'
import { formatBigInt } from '@pancakeswap/utils/formatBalance'
import { getAccountV2FarmingBCakeWrapperEarning } from 'state/farmsV4/state/accountPositions/fetcher'
import { useAllEvmChainIds } from 'views/universalFarms/hooks/useMultiChains'

import type { V2HarvestTarget } from './useEvmHarvestAll'
import { useSolanaHarvestModalData, type SolanaHarvestModalData } from './useSolanaHarvestModalData'
import {
  flushHarvestModalEvmPositionsCache,
  harvestModalCurrentChainEvmPositionsPending,
  harvestModalEvmPositionsCacheAtom,
  harvestModalOtherChainsScanSatisfied,
  mergeHarvestModalChainSlice,
  mergeHarvestModalOtherChainsSlice,
} from '../state/harvestModalEvmPositionsCache'

export interface V3HarvestPositionEnriched {
  position: PositionDetail
  pendingCakeAmount: number
  earningsUSD: number
}

export interface InfinityHarvestPositionEnriched {
  position: InfinityCLPositionDetail | InfinityBinPositionDetail
  earningsUSD: number
  cakeAmount: number
}

/** Per-position V2 / stable-swap bCake wrapper pending reward (USD + human CAKE), keyed like V2HarvestTarget.key */
export type V2StableHarvestEarningsByKey = Record<string, { earningsUSD: number; pendingCakeAmount: number }>

export interface HarvestModalData {
  v3HarvestPositions: V3HarvestPositionEnriched[]
  infinityHarvestPositions: InfinityHarvestPositionEnriched[]
  v2Positions: V2LPDetail[]
  stablePositions: StableLPDetail[]
  evmTotalEarningsUSD: number
  v3StakedTokenIds: string[]
  v2Targets: V2HarvestTarget[]
  /** Pending CAKE from bCake wrappers (V2 + stable), for list rows + totals */
  v2StableEarningsByKey: V2StableHarvestEarningsByKey
  otherChainsWithRewards: number[]
  solanaPositions: SolanaHarvestModalData['solanaPositions']
  solanaTotalEarningsUSD: number
  solanaHarvestTargets: SolanaHarvestModalData['solanaHarvestTargets']
  totalEarningsUSD: number
  /** True while fetching EVM position data for the active chain only */
  isCurrentChainEvmLoading: boolean
  /** True while scanning other EVM chains for the switch-network alert */
  isOtherChainsEvmLoading: boolean
  solanaLoading: boolean
}

/**
 * Fetches EVM positions for the active chain first (for immediate UI), other EVM chains
 * in parallel for the switch-network alert, and Solana via useSolanaHarvestModalData.
 */
export function useHarvestModalData(): HarvestModalData {
  const { chainId } = useActiveChainId()
  const { address: account } = useAccount()
  const cakePrice = useCakePrice()
  const allEvmChainIds = useAllEvmChainIds()
  const harvestEvmCache = useAtomValue(harvestModalEvmPositionsCacheAtom)
  const setHarvestEvmCache = useSetAtom(harvestModalEvmPositionsCacheAtom)

  const currentEvmChainIds = useMemo(() => (chainId != null && !isSolana(chainId) ? [chainId] : []), [chainId])
  const otherEvmChainIds = useMemo(() => allEvmChainIds.filter((id) => id !== chainId), [allEvmChainIds, chainId])

  // --- Current chain: show harvest UI as soon as this completes ---
  const { data: infinityCLCurrent, pending: p1c } = useAccountInfinityCLPositions(currentEvmChainIds, account)
  const { data: infinityBinCurrent, pending: p2c } = useAccountInfinityBinPositions(account, currentEvmChainIds)
  const { data: v3Current, pending: p3c } = useAccountV3Positions(currentEvmChainIds, account)
  const { data: v2Current, pending: p4c } = useAccountV2LpDetails(currentEvmChainIds, account)
  const { data: stableCurrent, pending: p5c } = useAccountStableLpDetails(currentEvmChainIds, account)
  const { data: infinityStableCurrent, pending: p6c } = useAccountInfinityStablePositions(currentEvmChainIds, account)

  // --- Other chains: background scan for “switch network” message ---
  const { data: infinityCLOther, pending: p1o } = useAccountInfinityCLPositions(otherEvmChainIds, account)
  const { data: infinityBinOther, pending: p2o } = useAccountInfinityBinPositions(account, otherEvmChainIds)
  const { data: v3Other, pending: p3o } = useAccountV3Positions(otherEvmChainIds, account)

  useEffect(() => {
    setHarvestEvmCache((prev) =>
      flushHarvestModalEvmPositionsCache(prev, {
        account,
        chainId,
        current: {
          p1c,
          p2c,
          p3c,
          p4c,
          p5c,
          p6c,
          infinityCL: infinityCLCurrent,
          infinityBin: infinityBinCurrent,
          v3: v3Current,
          v2: v2Current,
          stable: stableCurrent,
          infinityStable: infinityStableCurrent,
        },
        otherChainIds: otherEvmChainIds,
        other: {
          p1o,
          p2o,
          p3o,
          infinityCL: infinityCLOther,
          infinityBin: infinityBinOther,
          v3: v3Other,
        },
      }),
    )
  }, [
    account,
    chainId,
    p1c,
    p2c,
    p3c,
    p4c,
    p5c,
    p6c,
    infinityCLCurrent,
    infinityBinCurrent,
    v3Current,
    v2Current,
    stableCurrent,
    infinityStableCurrent,
    p1o,
    p2o,
    p3o,
    infinityCLOther,
    infinityBinOther,
    v3Other,
    otherEvmChainIds,
    setHarvestEvmCache,
  ])

  const {
    infinityCL: infinityCLForCurrent,
    infinityBin: infinityBinForCurrent,
    v3: v3ForCurrent,
    v2: v2ForCurrent,
    stable: stableForCurrent,
    infinityStable: infinityStableForCurrent,
  } = useMemo(
    () => ({
      infinityCL: mergeHarvestModalChainSlice(account, harvestEvmCache, chainId, p1c, infinityCLCurrent, 'infinityCL'),
      infinityBin: mergeHarvestModalChainSlice(
        account,
        harvestEvmCache,
        chainId,
        p2c,
        infinityBinCurrent,
        'infinityBin',
      ),
      v3: mergeHarvestModalChainSlice(account, harvestEvmCache, chainId, p3c, v3Current, 'v3'),
      v2: mergeHarvestModalChainSlice(account, harvestEvmCache, chainId, p4c, v2Current, 'v2'),
      stable: mergeHarvestModalChainSlice(account, harvestEvmCache, chainId, p5c, stableCurrent, 'stable'),
      infinityStable: mergeHarvestModalChainSlice(
        account,
        harvestEvmCache,
        chainId,
        p6c,
        infinityStableCurrent,
        'infinityStable',
      ),
    }),
    [
      account,
      harvestEvmCache,
      chainId,
      p1c,
      p2c,
      p3c,
      p4c,
      p5c,
      p6c,
      infinityCLCurrent,
      infinityBinCurrent,
      v3Current,
      v2Current,
      stableCurrent,
      infinityStableCurrent,
    ],
  )

  const {
    v3: v3OtherMerged,
    infinityCL: infinityCLOtherMerged,
    infinityBin: infinityBinOtherMerged,
  } = useMemo(
    () => ({
      v3: mergeHarvestModalOtherChainsSlice(account, harvestEvmCache, otherEvmChainIds, p3o, v3Other, 'v3'),
      infinityCL: mergeHarvestModalOtherChainsSlice(
        account,
        harvestEvmCache,
        otherEvmChainIds,
        p1o,
        infinityCLOther,
        'infinityCL',
      ),
      infinityBin: mergeHarvestModalOtherChainsSlice(
        account,
        harvestEvmCache,
        otherEvmChainIds,
        p2o,
        infinityBinOther,
        'infinityBin',
      ),
    }),
    [account, harvestEvmCache, otherEvmChainIds, p1o, p2o, p3o, infinityCLOther, infinityBinOther, v3Other],
  )

  const isCurrentChainPositionsLayerLoading = useMemo(
    () =>
      harvestModalCurrentChainEvmPositionsPending(account, harvestEvmCache, chainId, {
        p1c,
        p2c,
        p3c,
        p4c,
        p5c,
        p6c,
      }),
    [account, harvestEvmCache, chainId, p1c, p2c, p3c, p4c, p5c, p6c],
  )

  const isOtherChainsEvmLoading =
    (p1o || p2o || p3o) && !harvestModalOtherChainsScanSatisfied(account, harvestEvmCache, otherEvmChainIds)

  const { data: farmsMap } = useQuery({
    queryKey: ['fetchAllUniversalFarmsMap'],
    queryFn: fetchAllUniversalFarmsMap,
    staleTime: 60_000,
  })

  // --- Infinity: positions on current chain with liquidity ---
  const infinityPositions = useMemo(
    () =>
      [...infinityCLForCurrent, ...infinityBinForCurrent].filter(
        (p): p is InfinityCLPositionDetail | InfinityBinPositionDetail => p.chainId === chainId && p.liquidity > 0n,
      ),
    [infinityCLForCurrent, infinityBinForCurrent, chainId],
  )

  // --- Per-position Infinity earnings: fetch ALL pool rewards in one call ---
  // usePoolFarmRewardsFormAPI without poolId → calls /farms/user-rewards/{chainId}/{address}
  // which returns per-pool, per-tokenId reward data for all positions at once.
  const hourTimestamp = useMemo(() => dayjs().startOf('hour').unix(), [])
  const { data: allPoolRewards } = usePoolFarmRewardsFormAPI({
    chainId,
    address: account,
    timestamp: hourTimestamp,
  })

  // Build a map: poolId → tokenId → cakeAmount (human-readable)
  const infinityEarningsMap = useMemo(() => {
    if (!allPoolRewards || !chainId) return {}
    // allPoolRewards items: { poolId, campaignId, tokenIds[], rewardAmounts[], rewardTokenAddress }
    const map: Record<string, Record<string, number>> = {}
    for (const reward of allPoolRewards) {
      const { poolId, tokenIds, rewardAmounts, rewardTokenAddress } = reward
      const token = getTokenByAddress(chainId, rewardTokenAddress)
      const decimals = token?.decimals ?? 18
      if (!map[poolId]) map[poolId] = {}
      tokenIds.forEach((tokenId, idx) => {
        const humanAmount = new BigNumber(rewardAmounts[idx]).div(new BigNumber(10).pow(decimals)).toNumber()
        map[poolId][tokenId] = (map[poolId][tokenId] ?? 0) + humanAmount
      })
    }
    return map
  }, [allPoolRewards, chainId])

  // --- Infinity positions enriched with per-position earnings (zero-reward positions excluded) ---
  const infinityHarvestPositions = useMemo((): InfinityHarvestPositionEnriched[] => {
    return infinityPositions
      .map((pos) => {
        let cakeAmount = 0
        const poolMap = infinityEarningsMap[pos.poolId]
        if (poolMap) {
          if (pos.protocol === Protocol.InfinityCLAMM) {
            const clPos = pos as InfinityCLPositionDetail
            cakeAmount = poolMap[clPos.tokenId.toString()] ?? 0
          } else {
            // BIN: sum all tokenId entries for this pool (one user = one position per pool)
            cakeAmount = Object.values(poolMap).reduce((acc, v) => acc + v, 0)
          }
        }
        const earningsUSD =
          cakeAmount > 0 && cakePrice.gt(0) ? new BigNumber(cakeAmount).times(cakePrice.toString()).toNumber() : 0
        return { position: pos, earningsUSD, cakeAmount }
      })
      .filter((p) => p.cakeAmount > 0)
  }, [infinityPositions, infinityEarningsMap, cakePrice])

  // --- V3: staked on current chain ---
  const v3StakedPositions = useMemo(
    () =>
      v3ForCurrent.filter(
        (p): p is PositionDetail =>
          !isSolana(p.chainId) && p.chainId === chainId && Boolean(p.isStaked) && p.tokenId !== undefined,
      ),
    [v3ForCurrent, chainId],
  )

  // All staked IDs (needed to query pending rewards for every position)
  const stakedBigIntIds = useMemo(
    () => v3StakedPositions.map((p) => BigInt(p.tokenId!.toString())),
    [v3StakedPositions],
  )

  const { tokenIdResults: v3PendingCakes, isLoading: v3EarningsLoading } = useStakedPositionsByUser(
    stakedBigIntIds,
    chainId,
  )

  const v3HarvestPositions = useMemo((): V3HarvestPositionEnriched[] => {
    return v3StakedPositions
      .map((pos, idx) => {
        const pendingCake = v3PendingCakes?.[idx] ?? 0n
        const amount = +formatBigInt(pendingCake, 5)
        const usd = new BigNumber(amount).times(cakePrice.toString()).toNumber()
        return { position: pos, pendingCakeAmount: amount, earningsUSD: usd }
      })
      .filter((p) => p.pendingCakeAmount > 0)
  }, [v3StakedPositions, v3PendingCakes, cakePrice])

  // Only harvest positions with actual rewards
  const v3StakedTokenIds = useMemo(
    () => v3HarvestPositions.map((p) => p.position.tokenId!.toString()),
    [v3HarvestPositions],
  )

  // --- V2: staked on current chain ---
  const v2Positions = useMemo(
    () =>
      v2ForCurrent.filter((p) => p.pair.chainId === chainId && Boolean(p.isStaked) && p.farmingBalance.greaterThan(0)),
    [v2ForCurrent, chainId],
  )

  // --- Stable: staked on current chain (regular + Infinity stable) ---
  const stablePositions = useMemo(() => {
    const all = [...stableForCurrent, ...infinityStableForCurrent]
    return all.filter(
      (p) => p.pair.liquidityToken.chainId === chainId && Boolean(p.isStaked) && p.farmingBalance.greaterThan(0),
    )
  }, [stableForCurrent, infinityStableForCurrent, chainId])

  // --- V2/Stable harvest targets ---
  const v2Targets = useMemo((): V2HarvestTarget[] => {
    if (!farmsMap || !chainId) return []
    const targets: V2HarvestTarget[] = []
    const addTarget = (key: string, lpAddress: string) => {
      const configKey = `${lpAddress.toLowerCase()}-${chainId}`
      const farmConfig = farmsMap[configKey] as
        | ({ bCakeWrapperAddress?: Address } & (V2PoolInfo | StablePoolInfo))
        | undefined
      if (!farmConfig?.bCakeWrapperAddress) return
      targets.push({
        key,
        lpAddress: lpAddress as Address,
        bCakeWrapperAddress: farmConfig.bCakeWrapperAddress,
      })
    }
    for (const pos of v2Positions) {
      const lp = pos.pair?.liquidityToken?.address
      if (lp) addTarget(`v2-${lp}`, lp)
    }
    for (const pos of stablePositions) {
      const lp: string | undefined = (pos as any).pair?.stableSwapAddress ?? pos.pair?.liquidityToken?.address
      if (lp) addTarget(`ss-${lp}`, lp)
    }
    return targets
  }, [v2Positions, stablePositions, farmsMap, chainId])

  const bCakeWrapperConfigs = useMemo((): BCakeWrapperFarmConfig[] => {
    if (!chainId) return []
    return v2Targets.map((t) => ({
      chainId,
      lpAddress: t.lpAddress,
      bCakeWrapperAddress: t.bCakeWrapperAddress,
    }))
  }, [chainId, v2Targets])

  const v2TargetsKey = useMemo(() => v2Targets.map((t) => `${t.bCakeWrapperAddress}`).join(','), [v2Targets])

  const { data: v2StablePendingWeiStrings, isPending: v2StablePendingLoading } = useQuery({
    queryKey: ['harvestModalV2StablePendingCake', chainId, account, v2TargetsKey],
    queryFn: () => getAccountV2FarmingBCakeWrapperEarning(chainId!, account!, bCakeWrapperConfigs),
    enabled: Boolean(account && chainId && bCakeWrapperConfigs.length > 0),
  })

  const v2StableEarningsByKey = useMemo((): V2StableHarvestEarningsByKey => {
    const out: V2StableHarvestEarningsByKey = {}
    if (!v2StablePendingWeiStrings?.length || !cakePrice.gt(0)) return out
    v2Targets.forEach((target, i) => {
      const weiStr = v2StablePendingWeiStrings[i]
      if (!weiStr) return
      const wei = BigInt(weiStr)
      if (wei === 0n) return
      const pendingCakeAmount = +formatBigInt(wei, 5)
      if (pendingCakeAmount <= 0) return
      const earningsUSD = new BigNumber(pendingCakeAmount).times(cakePrice.toString()).toNumber()
      out[target.key] = { earningsUSD, pendingCakeAmount }
    })
    return out
  }, [v2Targets, v2StablePendingWeiStrings, cakePrice])

  const isCurrentChainEvmLoading =
    isCurrentChainPositionsLayerLoading || v3EarningsLoading || (v2Targets.length > 0 && v2StablePendingLoading)

  // --- Other EVM chains with staked / Infinity liquidity (from background scan) ---
  // When the active chain is Solana, otherEvmChainIds is all EVM chains, so this still surfaces
  // “switch network” targets. When active is EVM, v3Other / infinity*Other exclude the current chain.
  const otherChainsWithRewards = useMemo(() => {
    if (chainId == null) return []
    const others = new Set<number>()
    for (const p of v3OtherMerged) {
      if (!isSolana(p.chainId) && p.isStaked) others.add(p.chainId)
    }
    for (const p of [...infinityCLOtherMerged, ...infinityBinOtherMerged]) {
      if (!isSolana(p.chainId) && p.liquidity > 0n) others.add(p.chainId)
    }
    return Array.from(others)
  }, [v3OtherMerged, infinityCLOtherMerged, infinityBinOtherMerged, chainId])

  const evmTotalEarningsUSD = useMemo(
    () =>
      infinityHarvestPositions.reduce((acc, p) => acc + p.earningsUSD, 0) +
      v3HarvestPositions.reduce((acc, p) => acc + p.earningsUSD, 0) +
      Object.values(v2StableEarningsByKey).reduce((acc, v) => acc + v.earningsUSD, 0),
    [infinityHarvestPositions, v3HarvestPositions, v2StableEarningsByKey],
  )

  const { solanaPositions, solanaTotalEarningsUSD, solanaHarvestTargets, solanaLoading } = useSolanaHarvestModalData()

  return {
    v3HarvestPositions,
    infinityHarvestPositions,
    v2Positions,
    stablePositions,
    evmTotalEarningsUSD,
    v3StakedTokenIds,
    v2Targets,
    v2StableEarningsByKey,
    otherChainsWithRewards,
    solanaPositions,
    solanaTotalEarningsUSD,
    solanaHarvestTargets,
    totalEarningsUSD: evmTotalEarningsUSD + solanaTotalEarningsUSD,
    isCurrentChainEvmLoading,
    isOtherChainsEvmLoading,
    solanaLoading,
  }
}
