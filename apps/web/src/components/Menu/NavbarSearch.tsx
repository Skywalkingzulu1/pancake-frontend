import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { TokenPairLogo } from 'components/TokenImage'
import { CHAIN_QUERY_NAME } from 'config/chains'
import { PERSIST_CHAIN_KEY } from 'config/constants'
import { ASSET_CDN } from 'config/constants/endpoints'
import { useAccountActiveChain } from 'hooks/useAccountActiveChain'
import { useActiveChainId } from 'hooks/useActiveChainId'
import { useAtom } from 'jotai'
import { useRouter } from 'next/router'
import { chainIdToExplorerInfoChainName, explorerApiClient } from 'state/info/api/client'
import { multiChainName, multiChainPaths } from 'state/info/constant'
import { InfoDataSource } from 'state/info/types'
import { getTokenInfoPath } from 'state/info/utils'
import { useCombinedActiveList } from 'state/lists/hooks'
import { styled } from 'styled-components'
import atomWithStorageWithErrorCatch from 'utils/atomWithStorageWithErrorCatch'
import { getTokenNameAlias, getTokenSymbolAlias } from 'utils/getTokenAlias'
import { safeGetAddress } from 'utils/safeGetAddress'
import { useAllChainsOpts } from 'views/universalFarms/hooks/useMultiChains'

import { ChainId, UnifiedChainId } from '@pancakeswap/chains'
import { useDebounce } from '@pancakeswap/hooks'
import { useTranslation } from '@pancakeswap/localization'
import { Token } from '@pancakeswap/sdk'
import {
  ArrowFirstIcon,
  ArrowForwardIcon,
  AtomBox,
  Box,
  ChevronDownIcon,
  EllipsisIcon,
  HistoryIcon,
  ModalV2,
  ModalWrapper,
  PoolsChartIcon,
  SearchIcon,
  Text,
  TokensOnPCSIcon,
  TradeIcon,
  useMatchBreakpoints,
} from '@pancakeswap/uikit'
import {
  CurrencyLogo,
  INetworkProps,
  NetworkFilter,
  type NetworkFilterHandle,
  TokenOverview,
} from '@pancakeswap/widgets-internal'
import { useInfiniteQuery, useQueries } from '@tanstack/react-query'

import { useWalletPanel } from './WalletPanelContext'

type SearchTab = 'all' | 'tokens' | 'pools'

type TokenSearchResult = {
  id: string
  kind: 'token'
  symbol: string
  name: string
  chainId: UnifiedChainId
  address: string
  volumeUSD: number
}

type PoolSearchResult = {
  id: string
  kind: 'pool'
  pairSymbol: string
  chainId: UnifiedChainId
  address: string
  token0Address: string
  token1Address: string
  volumeUSD: number
  tagLabel?: string
}

type SearchResult = TokenSearchResult | PoolSearchResult

type TopTokenApi = {
  id: string
  symbol: string
  name: string
  volumeUSD24h?: string | null
}

type TopPoolApi = {
  id: string
  protocol?: 'v2' | 'v3' | 'stable' | 'infinityBin' | 'infinityCl'
  token0: { id: string; symbol: string }
  token1: { id: string; symbol: string }
  volumeUSD24h?: string
}

const NAVBAR_SEARCH_RECENT_ITEMS_KEY = 'navbarSearchRecentItems'
const RECENT_SEARCH_STORAGE_LIMIT = 20
const RECENT_SEARCH_DISPLAY_LIMIT = 3
const ALL_TAB_DISPLAY_LIMIT = 3
const SEARCH_RESULTS_PAGE_SIZE = 20
const SEARCH_DEBOUNCE_MS = 300
const CHAIN_TOP_FETCH_STAGGER_MS = 1000
const TOP_TOKEN_PROTOCOLS = ['infinity', 'v3', 'v2'] as const
const TOP_POOL_PROTOCOLS = ['infinity', 'v3', 'v2'] as const
const SEARCH_POOL_PROTOCOLS = ['infinityCl', 'infinityBin', 'v3', 'v2'] as const
const INFINITY_SUPPORTED_CHAIN_IDS: UnifiedChainId[] = [56, 8453]
const navbarSearchRecentItemsAtom = atomWithStorageWithErrorCatch<SearchResult[]>(NAVBAR_SEARCH_RECENT_ITEMS_KEY, [])

const NETWORK_SHORT_LABELS: Partial<Record<UnifiedChainId, string>> = {
  56: 'BNB',
  1: 'ETH',
  324: 'ZK',
  42161: 'ARB',
  59144: 'LINEA',
  8453: 'BASE',
  204: 'OP',
}

const SearchRoot = styled.div`
  flex-shrink: 0;
`

const TriggerButton = styled.button<{ $mobile?: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: ${({ $mobile }) => ($mobile ? '36px' : 'auto')};
  min-width: ${({ $mobile }) => ($mobile ? '36px' : '129px')};
  height: ${({ $mobile }) => ($mobile ? '36px' : '40px')};
  padding: ${({ $mobile }) => ($mobile ? '0' : '8px 12px')};
  border-radius: ${({ $mobile }) => ($mobile ? '10px' : '999px')};
  cursor: pointer;
  flex-shrink: 0;
  border: 1px solid ${({ theme }) => theme.colors.dropdownDeep};
  background: ${({ theme }) => theme.colors.dropdown};
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
`

const Kbd = styled(Box)`
  min-width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  color: ${({ theme }) => theme.colors.textSubtle};
  background: ${({ theme }) => theme.colors.inputPrimary};
`

const SearchModalCard = styled.div`
  width: min(440px, calc(100vw - 16px));
  height: 488px;
  border-radius: 24px;
  border: 1px solid ${({ theme }) => theme.colors.cardBorder};
  background: ${({ theme }) => theme.colors.cardSecondary};
  overflow: hidden;
  display: flex;
  flex-direction: column;
`

const SearchPanelHeader = styled.div`
  padding: 16px 16px 8px;
  background: ${({ theme }) => theme.colors.cardSecondary};
`

const SearchField = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 8px 8px 8px 12px;
  border-radius: 16px;
  border: 1px solid ${({ theme }) => theme.colors.inputSecondary};
  background: ${({ theme }) => theme.colors.input};
  overflow: hidden;
`

const SearchInput = styled.input`
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: ${({ theme }) => theme.colors.text};
  font-size: 16px;
  font-weight: 400;
  outline: none;
  z-index: 10;

  &::placeholder {
    color: ${({ theme }) => theme.colors.textSubtle};
    font-weight: 400;
  }
`

const FiltersStack = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
`

const FiltersRow = styled.div`
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 8px;
`

const FilterButton = styled.button<{ $active: boolean }>`
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  color: ${({ theme, $active }) => ($active ? theme.colors.secondary : theme.colors.textSubtle)};
  font-size: 14px;
  font-weight: ${({ $active }) => ($active ? 600 : 400)};
`

const SearchPanelBody = styled.div`
  background: ${({ theme }) => theme.colors.cardSecondary};
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 11px 16px 16px;
  margin-right: 5px;
  &::-webkit-scrollbar {
    width: 6px;
  }
  scrollbar-width: thin;
`

const Section = styled.div`
  & + & {
    margin-top: 16px;
  }
`

const SectionTitle = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  color: ${({ theme }) => theme.colors.textSubtle};
  padding: 0 8px;
`

const ClearButton = styled.button`
  margin-left: auto;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  color: ${({ theme }) => theme.colors.secondary};
  font-size: 12px;
  font-weight: 600;
`

const ResultList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0;
`

const ResultRow = styled.button<{ $active?: boolean }>`
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  gap: 12px;
  padding: 8px;
  border: 0;
  border-radius: 16px;
  background: ${({ theme, $active }) => ($active ? theme.colors.tertiary : 'transparent')};
  cursor: pointer;
  text-align: left;
  transition: background 0.15s ease;

  &:hover {
    background: ${({ theme }) => theme.colors.tertiary};
  }
`

const ResultMeta = styled.div`
  flex: 1;
  min-width: 0;
`

const ResultTitleRow = styled.div`
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
`

const ResultSubLabel = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.24px;
  color: ${({ theme }) => theme.colors.textSubtle};
  text-transform: uppercase;
`

const ResultTag = styled.div`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 76px;
  height: 32px;
  padding: 0 10px;
  border-radius: 999px;
  background: ${({ theme }) => theme.colors.tertiary};
  color: ${({ theme }) => theme.colors.textSubtle};
  font-size: 14px;
  font-weight: 400;
  white-space: nowrap;
`

const MoreButton = styled.button`
  position: relative;
  border: 0;
  background: transparent;
  color: ${({ theme }) => theme.colors.textSubtle};
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 12px;
  flex-shrink: 0;
`

const ActionMenu = styled.div`
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 4;
  width: 148px;
  padding: 8px;
  border-radius: 24px;
  border: 1px solid ${({ theme }) => theme.colors.cardBorder};
  background: ${({ theme }) => theme.card.background};
`

const ActionMenuButton = styled.button`
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-radius: 16px;
  background: transparent;
  color: ${({ theme }) => theme.colors.text};
  cursor: pointer;
  font-size: 15px;
  font-weight: 600;

  &:hover {
    background: ${({ theme }) => theme.colors.tertiary};
  }
`

const SearchFieldContainer = styled.div`
  position: relative;
`

const ChainStackTrigger = styled.button`
  display: flex;
  align-items: center;
  padding: 0 4px;
  border: 0;
  background: transparent;
  cursor: pointer;
  flex-shrink: 0;
`

const NetworkFilterDropdown = styled.div`
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 10;
  width: 320px;

  .select-input-container {
    height: 0;
    min-height: 0;
    padding: 0;
    border: none !important;
    overflow: hidden;
    opacity: 0;
    pointer-events: none;
    box-shadow: none !important;
  }

  .p-multiselect-panel {
    padding: 8px 0;
    border-radius: 16px !important;
    border: 1px solid ${({ theme }) => theme.colors.secondary} !important;
    .p-multiselect-items-wrapper {
      height: auto;
    }
  }
`

const NetworkStack = styled.div`
  display: flex;
  align-items: center;
  padding-right: 12px;
`

const NetworkBadge = styled.div`
  width: 24px;
  height: 24px;
  margin-right: -8px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 35%;
  border: 2px solid ${({ theme }) => theme.colors.input};
  background: #1e1e1e;
  overflow: hidden;
`

const NetworkBadgeImage = styled.img`
  width: 16px;
  height: 16px;
  object-fit: contain;
  border-radius: 35%;
`

const NetworkOverflowBadge = styled.div`
  min-width: 24px;
  height: 24px;
  margin-right: -8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  border: 2px solid ${({ theme }) => theme.colors.input};
  background: ${({ theme }) => theme.colors.inputSecondary};
  color: ${({ theme }) => theme.colors.textSubtle};
  font-size: 14px;
  font-weight: 600;
  padding: 0 6px;
`

const SearchLogoWrap = styled.div`
  height: 40px;
  flex-shrink: 0;
  > div {
    height: 36px;
  }
`

const PoolOverviewWrap = styled.div`
  flex: 1;
  min-width: 0;
`

function getExplorerChainName(chainId: UnifiedChainId) {
  return chainIdToExplorerInfoChainName[chainId as keyof typeof chainIdToExplorerInfoChainName]
}

function getNetworkLabel(chainId: UnifiedChainId, options: { value: number; label: string }[]) {
  return options.find((option) => option.value === chainId)?.label ?? multiChainName[chainId] ?? ''
}

function getNetworkShortLabel(chainId: UnifiedChainId) {
  return NETWORK_SHORT_LABELS[chainId] ?? multiChainName[chainId] ?? ''
}

function getPoolInfoPath(pool: PoolSearchResult) {
  const chainQueryName = CHAIN_QUERY_NAME[pool.chainId]
  const chainPath = multiChainPaths[pool.chainId] ?? ''

  return `/info${chainPath}/pairs/${pool.address}?chain=${chainQueryName}&${PERSIST_CHAIN_KEY}=1`
}

function getSwapPath(item: SearchResult) {
  const chainQueryName = CHAIN_QUERY_NAME[item.chainId]

  if (item.kind === 'token') {
    return `/swap?outputCurrency=${item.address}&chain=${chainQueryName}&${PERSIST_CHAIN_KEY}=1`
  }

  return `/swap?inputCurrency=${item.token0Address}&outputCurrency=${item.token1Address}&chain=${chainQueryName}&${PERSIST_CHAIN_KEY}=1`
}

function getDetailPath(item: SearchResult) {
  if (item.kind === 'token') {
    return getTokenInfoPath(item.chainId as ChainId, item.address as `0x${string}`, InfoDataSource.V2)
  }

  return getPoolInfoPath(item)
}

function matchesSearch(item: SearchResult, query: string, networkLabel: string) {
  const normalizedQuery = query.trim().toLowerCase()

  if (!normalizedQuery) return true

  if (item.kind === 'token') {
    return [item.symbol, item.name, networkLabel, item.address].some((value) =>
      value.toLowerCase().includes(normalizedQuery),
    )
  }

  return [item.pairSymbol, networkLabel, item.tagLabel ?? '', item.address].some((value) =>
    value.toLowerCase().includes(normalizedQuery),
  )
}

function getSearchTitle(item: SearchResult) {
  return item.kind === 'token' ? item.symbol : item.pairSymbol
}

function getSearchSubtitle(item: SearchResult) {
  return item.kind === 'token' ? item.name : item.tagLabel ?? ''
}

function getSearchRank(item: SearchResult, query: string) {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return 0

  const title = getSearchTitle(item).toLowerCase()
  const subtitle = getSearchSubtitle(item).toLowerCase()
  const address = item.address.toLowerCase()

  if (title === normalizedQuery) return 0
  if (title.startsWith(normalizedQuery)) return 1
  if (subtitle === normalizedQuery) return 2
  if (subtitle.startsWith(normalizedQuery)) return 3
  if (address === normalizedQuery) return 4
  return 5
}

function sortByCurrentChain<T extends SearchResult>(items: T[], currentChainId?: UnifiedChainId) {
  return [...items].sort((a, b) => {
    if (a.chainId === currentChainId && b.chainId !== currentChainId) return -1
    if (b.chainId === currentChainId && a.chainId !== currentChainId) return 1
    if (b.volumeUSD !== a.volumeUSD) return b.volumeUSD - a.volumeUSD
    return getSearchTitle(a).localeCompare(getSearchTitle(b))
  })
}

function sortSearchResults<T extends SearchResult>(items: T[], query: string, currentChainId?: UnifiedChainId) {
  return [...items].sort((a, b) => {
    const rankDiff = getSearchRank(a, query) - getSearchRank(b, query)
    if (rankDiff !== 0) return rankDiff
    if (a.chainId === currentChainId && b.chainId !== currentChainId) return -1
    if (b.chainId === currentChainId && a.chainId !== currentChainId) return 1
    if (b.volumeUSD !== a.volumeUSD) return b.volumeUSD - a.volumeUSD
    return getSearchTitle(a).localeCompare(getSearchTitle(b))
  })
}

function isStoredSearchResult(value: unknown): value is SearchResult {
  if (!value || typeof value !== 'object') return false

  const item = value as Partial<SearchResult>

  if (item.kind === 'token') {
    return Boolean(item.id && item.symbol && item.name && item.chainId && item.address)
  }

  if (item.kind === 'pool') {
    return Boolean(
      item.id && item.pairSymbol && item.chainId && item.address && item.token0Address && item.token1Address,
    )
  }

  return false
}

function getPoolTagLabel(protocol?: TopPoolApi['protocol'] | (typeof TOP_POOL_PROTOCOLS)[number]) {
  switch (protocol) {
    case 'v2':
      return 'V2'
    case 'v3':
      return 'V3'
    case 'stable':
      return 'Stable'
    case 'infinity':
    case 'infinityCl':
    case 'infinityBin':
      return 'Infinity'
    default:
      return undefined
  }
}

function buildTokenSearchResult(chainId: UnifiedChainId, token: TopTokenApi): TokenSearchResult {
  const address = safeGetAddress(token.id) ?? token.id
  return {
    id: `${chainId}:${address}`,
    kind: 'token',
    symbol: getTokenSymbolAlias(address, chainId, token.symbol) ?? token.symbol,
    name: getTokenNameAlias(address, chainId, token.name) ?? token.name ?? '',
    chainId,
    address,
    volumeUSD: Number(token.volumeUSD24h ?? 0),
  }
}

function buildPoolSearchResult(
  chainId: UnifiedChainId,
  pool: TopPoolApi,
  protocol?: TopPoolApi['protocol'] | (typeof TOP_POOL_PROTOCOLS)[number],
): PoolSearchResult {
  const token0Address = safeGetAddress(pool.token0.id) ?? pool.token0.id
  const token1Address = safeGetAddress(pool.token1.id) ?? pool.token1.id
  const address = safeGetAddress(pool.id) ?? pool.id
  const symbol0 = getTokenSymbolAlias(token0Address, chainId, pool.token0.symbol) ?? pool.token0.symbol
  const symbol1 = getTokenSymbolAlias(token1Address, chainId, pool.token1.symbol) ?? pool.token1.symbol

  return {
    id: `${chainId}:${address}`,
    kind: 'pool',
    pairSymbol: `${symbol0} / ${symbol1}`,
    chainId,
    address,
    token0Address,
    token1Address,
    volumeUSD: Number(pool.volumeUSD24h ?? 0),
    tagLabel: getPoolTagLabel(pool.protocol ?? protocol),
  }
}

async function fetchTopTokensByProtocol(
  chainName: ReturnType<typeof getExplorerChainName>,
  protocol: (typeof TOP_TOKEN_PROTOCOLS)[number],
  signal?: AbortSignal,
): Promise<TopTokenApi[]> {
  if (!chainName) return [] as TopTokenApi[]

  switch (protocol) {
    case 'infinity':
      return (
        (
          await explorerApiClient.GET('/cached/tokens/infinity/{chainName}/list/top', {
            signal,
            params: { path: { chainName } },
          })
        ).data ?? []
      )
    case 'v3':
      return (
        (
          await explorerApiClient.GET('/cached/tokens/v3/{chainName}/list/top', {
            signal,
            params: { path: { chainName } },
          })
        ).data ?? []
      )
    case 'v2':
      return (
        (
          await explorerApiClient.GET('/cached/tokens/v2/{chainName}/list/top', {
            signal,
            params: { path: { chainName } },
          })
        ).data ?? []
      )
    default:
      return []
  }
}

async function fetchTopPoolsByProtocol(
  chainName: ReturnType<typeof getExplorerChainName>,
  protocol: (typeof TOP_POOL_PROTOCOLS)[number],
  signal?: AbortSignal,
) {
  if (!chainName) return [] as TopPoolApi[]

  switch (protocol) {
    case 'infinity':
      return (
        (
          await explorerApiClient.GET('/cached/pools/infinity/{chainName}/list/top', {
            signal,
            params: { path: { chainName } },
          })
        ).data ?? []
      )
    case 'v3':
      return (
        (
          await explorerApiClient.GET('/cached/pools/v3/{chainName}/list/top', {
            signal,
            params: { path: { chainName } },
          })
        ).data ?? []
      )
    case 'v2':
      return (
        (
          await explorerApiClient.GET('/cached/pools/v2/{chainName}/list/top', {
            signal,
            params: { path: { chainName } },
          })
        ).data ?? []
      )
    default:
      return []
  }
}

function getPoolSearchTerms(query: string) {
  return Array.from(
    new Set(
      query
        .trim()
        .toUpperCase()
        .split(/[^A-Z0-9]+/)
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ).slice(0, 5)
}

function isInfinitySupportedChain(chainId: UnifiedChainId) {
  return INFINITY_SUPPORTED_CHAIN_IDS.includes(chainId)
}

function getTopTokenProtocolsForChain(chainId: UnifiedChainId) {
  return TOP_TOKEN_PROTOCOLS.filter((protocol) => protocol !== 'infinity' || isInfinitySupportedChain(chainId))
}

function getTopPoolProtocolsForChain(chainId: UnifiedChainId) {
  return TOP_POOL_PROTOCOLS.filter((protocol) => protocol !== 'infinity' || isInfinitySupportedChain(chainId))
}

function getSearchPoolProtocolsForChains(chainIds: UnifiedChainId[]) {
  const hasInfinitySupportedChain = chainIds.some(isInfinitySupportedChain)
  return SEARCH_POOL_PROTOCOLS.filter((protocol) =>
    protocol === 'infinityCl' || protocol === 'infinityBin' ? hasInfinitySupportedChain : true,
  )
}

function delayWithSignal(ms: number, signal?: AbortSignal) {
  if (!ms) {
    return Promise.resolve()
  }

  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }

    const timeoutId = window.setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort)
      resolve()
    }, ms)

    const handleAbort = () => {
      window.clearTimeout(timeoutId)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }

    signal?.addEventListener('abort', handleAbort, { once: true })
  })
}

function SearchTokenLogo({ chainId, address, symbol }: { chainId: UnifiedChainId; address: string; symbol?: string }) {
  const currencyInfo = useMemo(
    () => ({ address, symbol, chainId, isToken: true, isNative: false }),
    [address, symbol, chainId],
  )

  return (
    <SearchLogoWrap>
      <CurrencyLogo style={{ height: '36px' }} currency={currencyInfo} size="36px" showChainLogo />
    </SearchLogoWrap>
  )
}

function useNavbarTopTokens(chainIds: UnifiedChainId[], enabled: boolean) {
  return useQueries({
    queries: chainIds.map((chainId, index) => ({
      queryKey: ['navbarSearch', 'topTokens', chainId],
      queryFn: async ({ signal }: { signal?: AbortSignal }) => {
        const chainName = getExplorerChainName(chainId)
        if (!chainName) return [] as TokenSearchResult[]

        await delayWithSignal(index * CHAIN_TOP_FETCH_STAGGER_MS, signal)
        const protocols = getTopTokenProtocolsForChain(chainId)

        const protocolResults = await Promise.all(
          protocols.map((protocol) => fetchTopTokensByProtocol(chainName, protocol, signal)),
        )

        const tokenMap = new Map<string, TokenSearchResult>()
        protocolResults.flat().forEach((token) => {
          const result = buildTokenSearchResult(chainId, token)
          const existing = tokenMap.get(result.id)

          if (existing) {
            existing.volumeUSD += result.volumeUSD
            return
          }

          tokenMap.set(result.id, result)
        })

        return Array.from(tokenMap.values())
      },
      enabled: enabled && Boolean(getExplorerChainName(chainId)),
      staleTime: 300_000,
      refetchOnWindowFocus: false,
    })),
    combine(results) {
      return {
        data: results.flatMap((result) => result.data ?? []),
        isLoading: results.some((result) => result.isLoading),
      }
    },
  })
}

function useNavbarTopPools(chainIds: UnifiedChainId[], enabled: boolean) {
  return useQueries({
    queries: chainIds.map((chainId, index) => ({
      queryKey: ['navbarSearch', 'topPools', chainId],
      queryFn: async ({ signal }: { signal?: AbortSignal }) => {
        const chainName = getExplorerChainName(chainId)
        if (!chainName) return [] as PoolSearchResult[]

        await delayWithSignal(index * CHAIN_TOP_FETCH_STAGGER_MS, signal)
        const protocols = getTopPoolProtocolsForChain(chainId)

        const protocolResults = await Promise.all(
          protocols.map(async (protocol) => ({
            protocol,
            pools: await fetchTopPoolsByProtocol(chainName, protocol, signal),
          })),
        )

        return protocolResults.flatMap(({ protocol, pools }) =>
          pools.map((pool: TopPoolApi) => buildPoolSearchResult(chainId, pool, protocol)),
        )
      },
      enabled: enabled && Boolean(getExplorerChainName(chainId)),
      staleTime: 300_000,
      refetchOnWindowFocus: false,
    })),
    combine(results) {
      return {
        data: results.flatMap((result) => result.data ?? []),
        isLoading: results.some((result) => result.isLoading),
      }
    },
  })
}

function useNavbarSearchableTokens(chainIds: UnifiedChainId[]) {
  const activeList = useCombinedActiveList()

  return useMemo(() => {
    const tokenMap = new Map<string, TokenSearchResult>()

    chainIds.forEach((chainId) => {
      const chainTokenMap = activeList[chainId as ChainId] ?? {}

      Object.values(chainTokenMap).forEach(({ token }) => {
        const address = safeGetAddress(token.address) ?? token.address
        const id = `${chainId}:${address}`

        if (tokenMap.has(id)) return

        tokenMap.set(id, {
          id,
          kind: 'token',
          symbol: getTokenSymbolAlias(address, chainId, token.symbol) ?? token.symbol,
          name: getTokenNameAlias(address, chainId, token.name) ?? token.name ?? '',
          chainId,
          address,
          volumeUSD: 0,
        })
      })
    })

    return Array.from(tokenMap.values())
  }, [activeList, chainIds])
}

function useNavbarSearchPools(chainIds: UnifiedChainId[], query: string, enabled: boolean) {
  const chainNames = useMemo(() => chainIds.map((chainId) => getExplorerChainName(chainId)).filter(Boolean), [chainIds])
  const searchTerms = useMemo(() => getPoolSearchTerms(query), [query])
  const protocols = useMemo(() => getSearchPoolProtocolsForChains(chainIds), [chainIds])

  return useInfiniteQuery({
    queryKey: ['navbarSearch', 'searchPools', chainIds, query],
    initialPageParam: undefined as string | undefined,
    enabled: enabled && Boolean(query && chainNames.length > 0 && searchTerms.length > 0 && protocols.length > 0),
    queryFn: async ({ pageParam, signal }) => {
      const response = await explorerApiClient.GET('/cached/pools/list', {
        signal,
        params: {
          query: {
            orderBy: 'volumeUSD24h',
            protocols,
            chains: chainNames.length === 1 ? chainNames[0] : chainNames,
            tokenSymbols: searchTerms.length === 1 ? searchTerms[0] : searchTerms,
            after: pageParam,
          },
        },
      })

      const { data } = response
      return {
        rows:
          data?.rows.map((pool) => buildPoolSearchResult(pool.chainId as UnifiedChainId, pool, pool.protocol)) ?? [],
        hasNextPage: Boolean(data?.hasNextPage),
        endCursor: data?.endCursor,
      }
    },
    getNextPageParam: (lastPage) => (lastPage.hasNextPage ? lastPage.endCursor : undefined),
    staleTime: 300_000,
    refetchOnWindowFocus: false,
  })
}

const NavbarSearchSurface: React.FC<{ mobile?: boolean }> = ({ mobile = false }) => {
  const { t } = useTranslation()
  const router = useRouter()
  const { chainId: activeChainId } = useActiveChainId()
  const { account: evmAccount, solanaAccount, isWrongNetwork } = useAccountActiveChain()
  const { isMobile } = useMatchBreakpoints()
  const { openWalletPanel } = useWalletPanel()
  const allChainsOpts = useAllChainsOpts({ includeSolana: false })
  const allNetworkIds = useMemo(() => allChainsOpts.map((chain) => chain.value as UnifiedChainId), [allChainsOpts])
  const [open, setOpen] = useState(false)
  const [draftQuery, setDraftQuery] = useState('')
  const [activeTab, setActiveTab] = useState<SearchTab>('all')
  const [selectedNetworks, setSelectedNetworks] = useState<UnifiedChainId[]>([])
  const [activeActionMenuKey, setActiveActionMenuKey] = useState<string | null>(null)
  const [showNetworkSelector, setShowNetworkSelector] = useState(false)
  const [storedRecentItems, setRecentItems] = useAtom(navbarSearchRecentItemsAtom)
  const [visibleTokenCount, setVisibleTokenCount] = useState(SEARCH_RESULTS_PAGE_SIZE)
  const [visiblePoolCount, setVisiblePoolCount] = useState(SEARCH_RESULTS_PAGE_SIZE)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const networkSelectorRef = useRef<HTMLDivElement | null>(null)
  const networkFilterPanelRef = useRef<NetworkFilterHandle | null>(null)
  const searchBodyRef = useRef<HTMLDivElement | null>(null)
  const debouncedQuery = useDebounce(draftQuery.trim(), SEARCH_DEBOUNCE_MS)

  useEffect(() => {
    setSelectedNetworks((current) => {
      const next = current.length === 0 ? allNetworkIds : current.filter((chainId) => allNetworkIds.includes(chainId))

      if (next.length === current.length && next.every((chainId, index) => chainId === current[index])) {
        return current
      }

      return next
    })
  }, [allNetworkIds])

  const closeOverlay = useCallback(() => {
    setOpen(false)
    setActiveActionMenuKey(null)
    setShowNetworkSelector(false)
  }, [])

  useEffect(() => {
    if (!open) return undefined

    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)

    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!showNetworkSelector) return undefined

    const handleClickOutside = (event: MouseEvent) => {
      if (networkSelectorRef.current?.contains(event.target as Node)) return
      setShowNetworkSelector(false)
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [showNetworkSelector])

  useEffect(() => {
    if (showNetworkSelector) {
      networkFilterPanelRef.current?.show()
    }
  }, [showNetworkSelector])

  const queriedChainIds = useMemo(
    () => selectedNetworks.filter((chainId) => Boolean(getExplorerChainName(chainId))),
    [selectedNetworks],
  )

  const hasSearchQuery = debouncedQuery.length > 0
  const showTokensSection = activeTab === 'all' || activeTab === 'tokens'
  const showPoolsSection = activeTab === 'all' || activeTab === 'pools'
  const shouldFetchTopTokens = open && !hasSearchQuery && showTokensSection
  const shouldFetchTopPools = open && !hasSearchQuery && showPoolsSection
  const shouldFetchSearchPools = open && hasSearchQuery && showPoolsSection

  const topTokensQuery = useNavbarTopTokens(queriedChainIds, shouldFetchTopTokens)
  const topPoolsQuery = useNavbarTopPools(queriedChainIds, shouldFetchTopPools)
  const searchableTokens = useNavbarSearchableTokens(queriedChainIds)
  const searchedPoolsQuery = useNavbarSearchPools(queriedChainIds, debouncedQuery, shouldFetchSearchPools)

  const tokenResults = useMemo(() => {
    if (!hasSearchQuery) {
      return sortByCurrentChain(topTokensQuery.data, activeChainId)
    }

    const matchedTokens = searchableTokens.filter((token) =>
      matchesSearch(token, debouncedQuery, getNetworkLabel(token.chainId, allChainsOpts)),
    )

    return sortSearchResults(matchedTokens, debouncedQuery, activeChainId)
  }, [activeChainId, allChainsOpts, debouncedQuery, hasSearchQuery, searchableTokens, topTokensQuery.data])

  const searchedPools = useMemo(() => {
    const rows = searchedPoolsQuery.data?.pages.flatMap((page) => page.rows) ?? []
    return sortSearchResults(rows, debouncedQuery, activeChainId)
  }, [activeChainId, debouncedQuery, searchedPoolsQuery.data])

  const poolResults = useMemo(() => {
    if (hasSearchQuery) {
      return searchedPools
    }

    return sortByCurrentChain(topPoolsQuery.data, activeChainId)
  }, [activeChainId, hasSearchQuery, searchedPools, topPoolsQuery.data])

  const displayedTokens = useMemo(() => {
    if (activeTab === 'all') {
      return tokenResults.slice(0, ALL_TAB_DISPLAY_LIMIT)
    }

    if (hasSearchQuery) {
      return tokenResults.slice(0, visibleTokenCount)
    }

    return tokenResults
  }, [activeTab, hasSearchQuery, tokenResults, visibleTokenCount])

  const displayedPools = useMemo(() => {
    if (activeTab === 'all') {
      return poolResults.slice(0, ALL_TAB_DISPLAY_LIMIT)
    }

    if (hasSearchQuery) {
      return poolResults.slice(0, visiblePoolCount)
    }

    return poolResults
  }, [activeTab, hasSearchQuery, poolResults, visiblePoolCount])

  const recentItems = useMemo(
    () => storedRecentItems.filter(isStoredSearchResult).slice(0, RECENT_SEARCH_STORAGE_LIMIT),
    [storedRecentItems],
  )

  const visibleRecentItems = useMemo(() => {
    const filteredItems =
      activeTab === 'all'
        ? recentItems
        : recentItems.filter((item) => item.kind === (activeTab === 'tokens' ? 'token' : 'pool'))

    return filteredItems.slice(0, RECENT_SEARCH_DISPLAY_LIMIT)
  }, [activeTab, recentItems])
  const visibleNetworkIds = useMemo(() => selectedNetworks.slice(0, 3), [selectedNetworks])

  const recordRecentItem = useCallback(
    (item: SearchResult) => {
      setRecentItems((current) =>
        [item, ...current.filter((entry) => entry.id !== item.id)].slice(0, RECENT_SEARCH_STORAGE_LIMIT),
      )
    },
    [setRecentItems],
  )

  const clearRecentItems = useCallback(() => {
    setRecentItems([])
  }, [setRecentItems])

  const openResult = useCallback(
    (item: SearchResult) => {
      recordRecentItem(item)
      closeOverlay()
      router.push(getDetailPath(item))
    },
    [closeOverlay, recordRecentItem, router],
  )

  const runAction = useCallback(
    (item: SearchResult, action: 'swap' | 'send' | 'receive') => {
      recordRecentItem(item)
      closeOverlay()

      if (action === 'swap') {
        router.push(getSwapPath(item))
        return
      }

      openWalletPanel(
        action,
        action === 'send' && item.kind === 'token' ? { chainId: item.chainId, tokenAddress: item.address } : undefined,
      )
    },
    [closeOverlay, openWalletPanel, recordRecentItem, router],
  )

  const hasRecentItems = visibleRecentItems.length > 0
  const isLoading = hasSearchQuery ? searchedPoolsQuery.isLoading : topTokensQuery.isLoading || topPoolsQuery.isLoading
  const canOpenWalletActions = Boolean(evmAccount || solanaAccount || isWrongNetwork)

  const handleNetworkChange = useCallback<INetworkProps['onChange']>(
    (value, event) => {
      if (value.length === 0) {
        event.preventDefault()
        setSelectedNetworks([activeChainId])
        return
      }

      setSelectedNetworks(value as UnifiedChainId[])
    },
    [activeChainId],
  )

  useEffect(() => {
    setVisibleTokenCount(SEARCH_RESULTS_PAGE_SIZE)
    setVisiblePoolCount(SEARCH_RESULTS_PAGE_SIZE)
    setActiveActionMenuKey(null)
    searchBodyRef.current?.scrollTo({ top: 0 })
  }, [activeTab, debouncedQuery, selectedNetworks])

  useEffect(() => {
    const container = searchBodyRef.current
    if (!container || !hasSearchQuery || activeTab === 'all') return undefined

    let timeoutId: number | null = null
    const handleScroll = () => {
      const scrollPercentage = (container.scrollTop + container.clientHeight) / container.scrollHeight
      if (scrollPercentage < 0.95) return

      if (activeTab === 'tokens') {
        setVisibleTokenCount((current) => Math.min(current + SEARCH_RESULTS_PAGE_SIZE, tokenResults.length))
        return
      }

      setVisiblePoolCount((current) => Math.min(current + SEARCH_RESULTS_PAGE_SIZE, poolResults.length))
    }

    const debouncedHandleScroll = () => {
      if (timeoutId) {
        window.clearTimeout(timeoutId)
      }
      timeoutId = window.setTimeout(handleScroll, 100)
    }

    container.addEventListener('scroll', debouncedHandleScroll)

    return () => {
      container.removeEventListener('scroll', debouncedHandleScroll)
      if (timeoutId) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [activeTab, hasSearchQuery, poolResults.length, tokenResults.length])

  useEffect(() => {
    if (
      !hasSearchQuery ||
      activeTab !== 'pools' ||
      !searchedPoolsQuery.hasNextPage ||
      searchedPoolsQuery.isFetchingNextPage ||
      visiblePoolCount + SEARCH_RESULTS_PAGE_SIZE <= poolResults.length
    ) {
      return
    }

    searchedPoolsQuery.fetchNextPage()
  }, [activeTab, hasSearchQuery, poolResults.length, searchedPoolsQuery, visiblePoolCount])

  const renderResultRow = useCallback(
    (item: SearchResult, sectionKey: 'recent' | 'tokens' | 'pools') => {
      const actionMenuKey = `${sectionKey}:${item.id}`
      const isActionOpen = activeActionMenuKey === actionMenuKey

      if (item.kind === 'pool') {
        const token0 = new Token(item.chainId, item.token0Address as `0x${string}`, 18, '', '')
        const token1 = new Token(item.chainId, item.token1Address as `0x${string}`, 18, '', '')

        return (
          <ResultRow key={item.id} onClick={() => openResult(item)} $active={isActionOpen}>
            <PoolOverviewWrap>
              <TokenOverview
                isReady
                token={token0}
                quoteToken={token1}
                titleFontSize="14px"
                iconWidth="40px"
                showChainLogo
                icon={
                  <TokenPairLogo
                    width={40}
                    height={40}
                    variant="inverted"
                    primaryToken={token0}
                    secondaryToken={token1}
                  />
                }
                title={item.pairSymbol}
                desc={getNetworkShortLabel(item.chainId)}
              />
            </PoolOverviewWrap>
            {item.tagLabel ? <ResultTag>{item.tagLabel}</ResultTag> : null}
            <MoreButton
              type="button"
              aria-label={t('Open search result actions')}
              onClick={(event) => {
                event.stopPropagation()
                setActiveActionMenuKey((current) => (current === actionMenuKey ? null : actionMenuKey))
              }}
            >
              <EllipsisIcon width="18px" color="textSubtle" />
              {isActionOpen && (
                <ActionMenu onClick={(event) => event.stopPropagation()}>
                  <ActionMenuButton type="button" onClick={() => runAction(item, 'swap')}>
                    <TradeIcon width="16px" color="textSubtle" />
                    {t('Swap')}
                  </ActionMenuButton>
                </ActionMenu>
              )}
            </MoreButton>
          </ResultRow>
        )
      }

      return (
        <ResultRow key={item.id} onClick={() => openResult(item)} $active={isActionOpen}>
          <SearchTokenLogo address={item.address} chainId={item.chainId} symbol={item.symbol} />
          <ResultMeta>
            <ResultTitleRow>
              <Text bold fontSize="14px" color="text" style={{ lineHeight: 1.4 }}>
                {item.symbol}
              </Text>
              <Text color="textSubtle" fontSize="14px" style={{ lineHeight: 1.4 }}>
                {item.name}
              </Text>
            </ResultTitleRow>
            <ResultSubLabel>{getNetworkShortLabel(item.chainId)}</ResultSubLabel>
          </ResultMeta>
          <MoreButton
            type="button"
            aria-label={t('Open search result actions')}
            onClick={(event) => {
              event.stopPropagation()
              setActiveActionMenuKey((current) => (current === actionMenuKey ? null : actionMenuKey))
            }}
          >
            <EllipsisIcon width="18px" color="textSubtle" />
            {isActionOpen && (
              <ActionMenu onClick={(event) => event.stopPropagation()}>
                <ActionMenuButton type="button" onClick={() => runAction(item, 'swap')}>
                  <TradeIcon width="16px" color="textSubtle" />
                  {t('Swap')}
                </ActionMenuButton>
                {canOpenWalletActions && (
                  <ActionMenuButton type="button" onClick={() => runAction(item, 'send')}>
                    <ArrowForwardIcon width="16px" color="textSubtle" />
                    {t('Send')}
                  </ActionMenuButton>
                )}
                {canOpenWalletActions && (
                  <ActionMenuButton type="button" onClick={() => runAction(item, 'receive')}>
                    <ArrowFirstIcon width="16px" color="textSubtle" style={{ transform: 'rotate(-90deg)' }} />
                    {t('Receive')}
                  </ActionMenuButton>
                )}
              </ActionMenu>
            )}
          </MoreButton>
        </ResultRow>
      )
    },
    [activeActionMenuKey, canOpenWalletActions, openResult, runAction, t],
  )

  return (
    <SearchRoot>
      <TriggerButton
        type="button"
        $mobile={mobile}
        aria-expanded={open}
        aria-label={mobile ? t('Open navbar search') : t('Search tokens and pools')}
        onClick={() => {
          setOpen(true)
          setActiveActionMenuKey(null)
        }}
      >
        <SearchIcon color="textSubtle" width={mobile ? '20px' : '18px'} />
        {!mobile && (
          <>
            <Text color="textSubtle" fontSize="14px" style={{ flex: 1, textAlign: 'left' }}>
              {t('Search')}
            </Text>
            <Kbd>/</Kbd>
          </>
        )}
      </TriggerButton>

      <ModalV2 isOpen={open} onDismiss={closeOverlay} closeOnOverlayClick>
        <ModalWrapper
          onDismiss={closeOverlay}
          minWidth={isMobile ? 'calc(100vw - 16px)' : '440px'}
          maxWidth="calc(100vw - 16px)"
          minHeight="120px"
          hideCloseButton
          containerStyle={{ width: isMobile ? 'calc(100vw - 16px)' : undefined }}
        >
          <SearchModalCard>
            <SearchPanelHeader>
              <SearchFieldContainer ref={networkSelectorRef}>
                <SearchField>
                  <SearchIcon color="textSubtle" width="24px" />
                  <SearchInput
                    ref={inputRef}
                    value={draftQuery}
                    placeholder={t('Search Tokens / Pools')}
                    onChange={(event) => setDraftQuery(event.currentTarget.value)}
                  />
                  <ChainStackTrigger
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setShowNetworkSelector((prev) => !prev)
                    }}
                    onMouseDown={(e) => {
                      e.stopPropagation()
                    }}
                  >
                    <NetworkStack>
                      {visibleNetworkIds.map((chainId) => (
                        <NetworkBadge key={chainId}>
                          <NetworkBadgeImage
                            alt={`chain-${chainId}`}
                            src={`${ASSET_CDN}/web/chains/square/${chainId}.svg`}
                          />
                        </NetworkBadge>
                      ))}
                      {selectedNetworks.length > 3 && (
                        <NetworkOverflowBadge>+{selectedNetworks.length - 3}</NetworkOverflowBadge>
                      )}
                    </NetworkStack>
                    <ChevronDownIcon width="20px" color="textSubtle" />
                  </ChainStackTrigger>
                </SearchField>
                {showNetworkSelector && (
                  <NetworkFilterDropdown>
                    <NetworkFilter
                      panelRef={networkFilterPanelRef}
                      data={allChainsOpts}
                      value={selectedNetworks}
                      onChange={handleNetworkChange}
                      multiple
                      onPanelClose={() => setShowNetworkSelector(false)}
                    />
                  </NetworkFilterDropdown>
                )}
              </SearchFieldContainer>

              <FiltersStack>
                <FiltersRow>
                  <FilterButton type="button" $active={activeTab === 'all'} onClick={() => setActiveTab('all')}>
                    {t('All')}
                  </FilterButton>
                  <FilterButton type="button" $active={activeTab === 'tokens'} onClick={() => setActiveTab('tokens')}>
                    {t('Tokens')}
                  </FilterButton>
                  <FilterButton type="button" $active={activeTab === 'pools'} onClick={() => setActiveTab('pools')}>
                    {t('Pools')}
                  </FilterButton>
                </FiltersRow>
              </FiltersStack>
            </SearchPanelHeader>

            <SearchPanelBody ref={searchBodyRef}>
              {!hasSearchQuery && hasRecentItems && (
                <Section>
                  <SectionTitle>
                    <HistoryIcon width="16px" color="textSubtle" />
                    <Text color="textSubtle" fontSize="12px">
                      {t('Recent Searches')}
                    </Text>
                    <ClearButton type="button" onClick={clearRecentItems}>
                      {t('Clear')}
                    </ClearButton>
                  </SectionTitle>
                  <ResultList>{visibleRecentItems.map((item) => renderResultRow(item, 'recent'))}</ResultList>
                </Section>
              )}

              {showTokensSection && (
                <Section>
                  <SectionTitle>
                    <TokensOnPCSIcon width="16px" color="textSubtle" />
                    <Text color="textSubtle" fontSize="12px">
                      {hasSearchQuery ? t('Tokens') : t('Tokens by 24h volume')}
                    </Text>
                  </SectionTitle>
                  {displayedTokens.length > 0 ? (
                    <ResultList>{displayedTokens.map((item) => renderResultRow(item, 'tokens'))}</ResultList>
                  ) : null}
                </Section>
              )}

              {showPoolsSection && (
                <Section>
                  <SectionTitle>
                    <PoolsChartIcon width="16px" color="textSubtle" />
                    <Text color="textSubtle" fontSize="12px">
                      {hasSearchQuery ? t('Pools') : t('Pools by 24h volume')}
                    </Text>
                  </SectionTitle>
                  {displayedPools.length > 0 ? (
                    <ResultList>{displayedPools.map((item) => renderResultRow(item, 'pools'))}</ResultList>
                  ) : null}
                </Section>
              )}

              {searchedPoolsQuery.isFetchingNextPage &&
                activeTab === 'pools' &&
                hasSearchQuery &&
                displayedPools.length > 0 && (
                  <Section>
                    <Text color="textSubtle" textAlign="center" py="8px">
                      {t('Loading more...')}
                    </Text>
                  </Section>
                )}

              {isLoading && displayedTokens.length === 0 && displayedPools.length === 0 && (
                <Section>
                  <Text color="textSubtle" textAlign="center" py="24px">
                    {t('Loading...')}
                  </Text>
                </Section>
              )}

              {!isLoading && hasSearchQuery && displayedTokens.length === 0 && displayedPools.length === 0 && (
                <Section>
                  <Text color="textSubtle" textAlign="center" py="24px">
                    {t('No matches found for %query%', { query: debouncedQuery })}
                  </Text>
                </Section>
              )}
            </SearchPanelBody>
          </SearchModalCard>
        </ModalWrapper>
      </ModalV2>
    </SearchRoot>
  )
}

export const NavbarSearchDesktop: React.FC = () => {
  return <NavbarSearchSurface />
}

export const NavbarSearchMobile: React.FC = () => {
  return (
    <AtomBox display={{ xs: 'flex', lg: 'none' }} alignItems="center">
      <NavbarSearchSurface mobile />
    </AtomBox>
  )
}
