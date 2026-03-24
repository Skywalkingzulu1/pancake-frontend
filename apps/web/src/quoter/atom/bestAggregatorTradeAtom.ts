import { OrderType } from '@pancakeswap/price-api-sdk'
import { InfinityRouter, Pool, SmartRouter } from '@pancakeswap/smart-router'
import { TradeType } from '@pancakeswap/swap-sdk-core'
import { WNATIVE } from '@pancakeswap/sdk'
import { withTimeout } from '@pancakeswap/utils/withTimeout'
import { GELATO_NATIVE } from 'config/constants'
import { AGGREGATOR_QUOTE_API } from 'config/constants/endpoints'
import { currencyUSDPriceAtom } from 'hooks/useCurrencyUsdPrice'
import { globalWorkerAtom } from 'hooks/useWorker'
import { nativeCurrencyAtom } from 'hooks/useNativeCurrency'
import { atomFamily } from 'jotai/utils'
import { QUOTE_TIMEOUT } from 'quoter/consts'
import { quoteTraceAtom } from 'quoter/perf/quoteTracker'
import { QuoteQuery } from 'quoter/quoter.types'
import { createQuoteProvider } from 'quoter/utils/createQuoteProvider'
import { createPoolQuery } from 'quoter/utils/createQuoteQuery'
import { filterPools } from 'quoter/utils/filterPoolsV3'
import { gasPriceWeiAtom } from 'quoter/utils/gasPriceAtom'
import { getAllowedPoolTypes } from 'quoter/utils/getAllowedPoolTypes'
import { fetchCandidatePoolsLite } from 'quoter/utils/poolQueries'
import { InterfaceOrder } from 'views/Swap/utils'
import { accountActiveChainAtom } from 'wallet/atoms/accountStateAtoms'
import { getAddress, isAddressEqual, zeroAddress } from 'viem'
import { atomWithLoadable } from './atomWithLoadable'

type AggregatorRoute = {
  percent?: number
  input_amount?: string
  output_amount?: string
  gas_use_estimate?: string
  path?: string[]
  pools?: string[]
}

type AggregatorTradeRow = {
  trade_type?: string
  input_amount?: string
  output_amount?: string
  gas_use_estimate?: string
  routes?: AggregatorRoute[]
}

type AggregatorQuoteResponse = {
  error?: string
  trades?: AggregatorTradeRow[]
}

function tokenAddressForAggregator(addr: string | undefined): string | undefined {
  if (!addr) return undefined
  try {
    const checksum = getAddress(addr as `0x${string}`)
    if (isAddressEqual(checksum, zeroAddress) || isAddressEqual(checksum, getAddress(GELATO_NATIVE))) {
      return undefined
    }
    return checksum
  } catch {
    return undefined
  }
}

function collectAggregatorPoolAddresses(trade: AggregatorTradeRow): Set<string> {
  const set = new Set<string>()
  for (const route of trade.routes ?? []) {
    for (const p of route.pools ?? []) {
      set.add(p.toLowerCase())
    }
  }
  return set
}

function filterCandidatePoolsByAggregator(candidatePools: Pool[], aggregatorPools: Set<string>): Pool[] {
  if (aggregatorPools.size === 0) {
    return candidatePools
  }
  const filtered = candidatePools.filter((pool) => aggregatorPools.has(SmartRouter.getPoolAddress(pool).toLowerCase()))
  return filtered.length > 0 ? filtered : candidatePools
}

/** Distinct cache entries for parallel strategies (e.g. single-hop vs multi-hop) sharing the same base quote hash. */
function isEqualAggregatorQuoteQuery(a: QuoteQuery, b: QuoteQuery) {
  return a.hash === b.hash && a.maxHops === b.maxHops && (a.maxSplits ?? 0) === (b.maxSplits ?? 0)
}

function pickBestAggregatorTrade(trades: AggregatorTradeRow[], tradeType: TradeType): AggregatorTradeRow | undefined {
  if (!trades?.length) return undefined
  if (tradeType === TradeType.EXACT_INPUT) {
    return trades.reduce((best, t) => {
      try {
        const bestOut = BigInt(best.output_amount ?? '0')
        const currOut = BigInt(t.output_amount ?? '0')
        return currOut > bestOut ? t : best
      } catch {
        return best
      }
    })
  }
  return trades.reduce((best, t) => {
    try {
      const bestIn = BigInt(best.input_amount ?? '0')
      const currIn = BigInt(t.input_amount ?? '0')
      return currIn < bestIn ? t : best
    } catch {
      return best
    }
  })
}

export const bestAggregatorTradeAtom = atomFamily((option: QuoteQuery) => {
  const { amount, currency, tradeType, maxSplits, gasLimit } = option
  return atomWithLoadable(async (get) => {
    if (!amount || !amount.currency || !currency) {
      return undefined
    }
    const { account } = get(accountActiveChainAtom)
    const quoteProvider = createQuoteProvider({
      gasLimit,
    })
    const worker = await get(globalWorkerAtom)

    if (!worker) {
      throw new Error('Quote worker not initialized')
    }
    const controller = new AbortController()
    const perf = get(quoteTraceAtom(option))
    perf.tracker.track('start')
    const { chainId } = currency

    const query = withTimeout(
      async () => {
        const { poolQuery, poolOptions } = createPoolQuery(option, controller)
        const candidatePools = await fetchCandidatePoolsLite(poolQuery, poolOptions)
        perf.tracker.track('pool_success')

        const filteredPools = filterPools(candidatePools)

        const tt = tradeType || TradeType.EXACT_INPUT
        const inputCur = tt === TradeType.EXACT_INPUT ? amount.currency : currency
        const outputCur = tt === TradeType.EXACT_INPUT ? currency : amount.currency

        const tokenIn = tokenAddressForAggregator(inputCur.wrapped.address)
        const tokenOut = tokenAddressForAggregator(outputCur.wrapped.address)
        if (!tokenIn || !tokenOut) {
          throw new Error('Invalid token pair for aggregator')
        }

        const wnative = WNATIVE[chainId as keyof typeof WNATIVE]
        if (!wnative) {
          throw new Error(`No WNATIVE for chain ${chainId}`)
        }

        const gasPriceWei = await get(gasPriceWeiAtom(currency?.chainId))
        const gasPriceStr =
          typeof gasPriceWei !== 'function' && gasPriceWei !== undefined ? gasPriceWei.toString() : '0'

        const params = new URLSearchParams({
          chain_id: String(chainId),
          token_in: tokenIn,
          token_out: tokenOut,
          amount: amount.quotient.toString(),
          trade_type: tt === TradeType.EXACT_INPUT ? 'exact_input' : 'exact_output',
          top: String(option.maxHops ?? 3),
          wrapped_native: wnative.address,
          gas_price_wei: gasPriceStr,
        })

        let aggPoolAddrs: Set<string> | undefined
        try {
          const res = await fetch(`${AGGREGATOR_QUOTE_API}?${params.toString()}`, {
            method: 'GET',
            signal: controller.signal,
            headers: { Accept: 'application/json' },
          })

          const json = (await res.json()) as AggregatorQuoteResponse
          if (res.ok && !json.error) {
            const bestAgg = pickBestAggregatorTrade(json.trades ?? [], tt)
            if (bestAgg) {
              aggPoolAddrs = collectAggregatorPoolAddresses(bestAgg)
            }
          }
        } catch {
          // Aggregator unavailable — fall back to unrestricted candidate pools (on-chain quote only).
        }

        const restrictedPools = filterCandidatePoolsByAggregator(filteredPools, aggPoolAddrs ?? new Set())

        const quoteCurrencyUsdPrice = await get(currencyUSDPriceAtom(currency))
        const nativeCurrency = get(nativeCurrencyAtom(currency.chainId))
        const nativeCurrencyUsdPrice = await get(currencyUSDPriceAtom(nativeCurrency))

        const quoterConfig = (quoteProvider as ReturnType<typeof SmartRouter.createQuoteProvider>)?.getConfig?.()
        const result = await worker.getBestTrade({
          chainId: currency.chainId,
          currency: SmartRouter.Transformer.serializeCurrency(currency),
          tradeType: tt,
          amount: {
            currency: SmartRouter.Transformer.serializeCurrency(amount.currency),
            value: amount.quotient.toString(),
          },
          gasPriceWei: typeof gasPriceWei !== 'function' ? gasPriceWei?.toString() : undefined,
          maxHops: option.maxHops ?? 3,
          maxSplits,
          poolTypes: getAllowedPoolTypes(option),
          candidatePools: restrictedPools.map(SmartRouter.Transformer.serializePool),
          onChainQuoterGasLimit: quoterConfig?.gasLimit?.toString(),
          quoteCurrencyUsdPrice,
          nativeCurrencyUsdPrice,
          signal: controller.signal,
          account,
        })

        const parsed = SmartRouter.Transformer.parseTrade(currency.chainId, result as any)
        parsed.quoteQueryHash = option.hash
        const order = {
          type: OrderType.PCS_CLASSIC,
          trade: parsed as any as InfinityRouter.InfinityTradeWithoutGraph<TradeType>,
        } as InterfaceOrder
        perf.tracker.success(order)
        return order
      },
      {
        ms: QUOTE_TIMEOUT[chainId as keyof typeof QUOTE_TIMEOUT] ?? 12_000,
        abort: () => {
          controller?.abort()
        },
      },
    )

    try {
      return await query()
    } catch (ex) {
      perf.tracker.fail(ex)
      controller?.abort()
      throw ex
    } finally {
      perf.tracker.report()
    }
  })
}, isEqualAggregatorQuoteQuery)
