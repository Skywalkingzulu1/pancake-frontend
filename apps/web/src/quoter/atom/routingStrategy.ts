import { getCurrencyAddress } from '@pancakeswap/swap-sdk-core'
import { Loadable } from '@pancakeswap/utils/Loadable'
import { Atom, atom } from 'jotai'
import { atomFamily } from 'jotai/utils'
import { AtomFamily } from 'jotai/vanilla/utils/atomFamily'
import { QuoteQuery } from 'quoter/quoter.types'
import { InterfaceOrder } from 'views/Swap/utils'
import { atomWithLoadable } from './atomWithLoadable'
import { bestAggregatorTradeAtom } from './bestAggregatorTradeAtom'
import { bestXApiAtom } from './bestXAPIAtom'
import { isRwaTokenAtom } from './rwaTokenAtoms'

type AtomType = AtomFamily<QuoteQuery, Atom<Loadable<InterfaceOrder>>>
export interface StrategyRoute {
  query: AtomType
  overrides: Partial<QuoteQuery>
  isShadow?: boolean // shadow queries don't provide final result, used for get quite quote for user
  priority?: number
  key: string
}

const Strategies = {
  'aggregator-light': {
    query: bestAggregatorTradeAtom,
    overrides: {
      maxHops: 1,
      maxSplits: 0,
    },
  },
  'aggregator-full': {
    query: bestAggregatorTradeAtom,
    overrides: {},
  },
  x: {
    query: bestXApiAtom,
    overrides: {},
  },
  /** Backward compat for `tokens-routing-config.json` */
  single: {
    query: bestAggregatorTradeAtom,
    overrides: {
      maxHops: 1,
      maxSplits: 0,
    },
  },
  'routing-sdk': {
    query: bestAggregatorTradeAtom,
    overrides: {},
  },
  full: {
    query: bestAggregatorTradeAtom,
    overrides: {},
  },
}

interface StrategyConfig {
  key: keyof typeof Strategies
  priority: number
  isShadow?: boolean
}

const RWA_ONLY_ROUTING_CONFIG: StrategyConfig[] = [
  {
    key: 'x',
    priority: 1,
  },
]

const defaultRoutingConfig: StrategyConfig[] = [
  {
    key: 'aggregator-light',
    priority: 1,
  },
  {
    key: 'aggregator-full',
    priority: 1,
  },
  {
    key: 'x',
    priority: 1,
  },
  {
    key: 'aggregator-full',
    priority: 2,
  },
]

interface TokenSpecificRoutingStrategy {
  [chainId: number]: {
    [address: string]: StrategyConfig[]
  }
}

export const getTokenRoutingConfig = async () => {
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_PROOF_API}/cms-config/tokens-routing-config.json`)
    if (!response.ok) {
      return {}
    }
    return response.json()
  } catch (ex) {
    return {}
  }
}

export const tokenRoutingConfigForInitAtom = atomWithLoadable<TokenSpecificRoutingStrategy>(async () => {
  try {
    return await getTokenRoutingConfig()
  } catch (ex) {
    return {}
  }
})

export const routingStrategyAtom = atomFamily(
  (query: QuoteQuery) => {
    return atom((get) => {
      const config = get(tokenRoutingConfigForInitAtom)
      if (!config.isJust()) {
        throw new Error('Routing config not loaded')
      }

      const { baseCurrency } = query
      const quoteCurrency = query.currency

      const baseAddress = baseCurrency ? getCurrencyAddress(baseCurrency)?.toLowerCase() : undefined
      const quoteAddress = quoteCurrency ? getCurrencyAddress(quoteCurrency)?.toLowerCase() : undefined

      const isRwaTrade =
        (baseCurrency && baseAddress
          ? get(isRwaTokenAtom({ chainId: baseCurrency.chainId, address: baseAddress }))
          : false) ||
        (quoteCurrency && quoteAddress
          ? get(isRwaTokenAtom({ chainId: quoteCurrency.chainId, address: quoteAddress }))
          : false)

      return getRoutingStrategy(query, config.unwrap(), isRwaTrade)
    })
  },
  (a, b) => a.hash === b.hash,
)

function getRoutingStrategy(
  query: QuoteQuery,
  tokenSpecificConfig: TokenSpecificRoutingStrategy,
  isRwaTrade: boolean,
): StrategyRoute[] {
  const currencyA = query.baseCurrency!
  const currencyB = query.currency!
  const { chainId } = currencyA
  const addressA = getCurrencyAddress(currencyA)
  const addressB = getCurrencyAddress(currencyB)
  if (isRwaTrade) {
    return RWA_ONLY_ROUTING_CONFIG.map((x) => ({ ...Strategies[x.key], ...x })) as StrategyRoute[]
  }
  const config =
    tokenSpecificConfig[chainId]?.[addressA] || tokenSpecificConfig[chainId]?.[addressB] || defaultRoutingConfig

  return config.map((x) => {
    const strategy = Strategies[x.key]
    if (!strategy) {
      throw new Error(`Routing strategy ${x.key} not found`)
    }
    return {
      ...strategy,
      ...x,
    } as StrategyRoute
  })
}
