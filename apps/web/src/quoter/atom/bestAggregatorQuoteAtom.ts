import { TradeType } from '@pancakeswap/swap-sdk-core'
import { WNATIVE } from '@pancakeswap/sdk'
import { AggregatorService } from '@pancakeswap/aggregator-sdk'
import { withTimeout } from '@pancakeswap/utils/withTimeout'
import { GELATO_NATIVE } from 'config/constants'
import { AGGREGATOR_API_BASE_URL } from 'config/constants/endpoints'
import { atomFamily } from 'jotai/utils'
import { QUOTE_TIMEOUT } from 'quoter/consts'
import { quoteTraceAtom } from 'quoter/perf/quoteTracker'
import type { QuoteQuery } from 'quoter/quoter.types'
import { gasPriceWeiAtom } from 'quoter/utils/gasPriceAtom'
import type { InterfaceOrder } from 'views/Swap/utils'
import { zeroAddress } from 'viem'
import { safeGetAddress, isAddressEqual } from 'utils/safeGetAddress'
import { atomWithLoadable } from './atomWithLoadable'

const aggregatorService = new AggregatorService(AGGREGATOR_API_BASE_URL ?? '')

function getTokenAddress(addr: string | undefined): string | undefined {
  const checksummed = safeGetAddress(addr)
  if (!checksummed) return undefined
  if (isAddressEqual(checksummed, zeroAddress) || isAddressEqual(checksummed, GELATO_NATIVE)) {
    return undefined
  }
  return checksummed
}

function isEqualAggregatorQuoteQuery(a: QuoteQuery, b: QuoteQuery) {
  return a.hash === b.hash
}

export const bestAggregatorQuoteAtom = atomFamily((option: QuoteQuery) => {
  const { amount, currency, tradeType } = option
  return atomWithLoadable(async (get) => {
    if (!amount || !amount.currency || !currency) {
      return undefined
    }

    const controller = new AbortController()
    const perf = get(quoteTraceAtom(option))
    perf.tracker.track('start')
    const { chainId } = currency

    const query = withTimeout(
      async () => {
        const tt = tradeType || TradeType.EXACT_INPUT
        const inputCur = tt === TradeType.EXACT_INPUT ? amount.currency : currency
        const outputCur = tt === TradeType.EXACT_INPUT ? currency : amount.currency

        const tokenIn = getTokenAddress(inputCur.wrapped.address)
        const tokenOut = getTokenAddress(outputCur.wrapped.address)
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

        const order = await aggregatorService.getQuote(
          {
            chainId,
            tokenIn,
            tokenOut,
            amount: amount.quotient.toString(),
            tradeType: tt,
            wrappedNative: wnative.address,
            gasPriceWei: gasPriceStr,
          },
          controller.signal,
        )

        if (!order) {
          throw new Error('No valid trade from aggregator')
        }

        const result = order as unknown as InterfaceOrder
        result.trade.quoteQueryHash = option.hash
        perf.tracker.success(result)
        return result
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
