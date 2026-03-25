import { OrderType } from '@pancakeswap/price-api-sdk'
import { PoolType, RouteType } from '@pancakeswap/smart-router'
import { CurrencyAmount, Token, TradeType } from '@pancakeswap/swap-sdk-core'

import type { AggregatorPoolInfo, AggregatorPoolType, AggregatorQuoteResponse } from './types'

const POOL_TYPE_MAP: Record<AggregatorPoolType, PoolType> = {
  v2: PoolType.V2,
  v3: PoolType.V3,
  stable: PoolType.STABLE,
  infinityCl: PoolType.InfinityCL,
  infinityBin: PoolType.InfinityBIN,
  infinityStable: PoolType.InfinityStable,
}

const ROUTE_TYPE_MAP: Record<AggregatorPoolType, RouteType> = {
  v2: RouteType.V2,
  v3: RouteType.V3,
  stable: RouteType.STABLE,
  infinityCl: RouteType.InfinityCL,
  infinityBin: RouteType.InfinityBIN,
  infinityStable: RouteType.InfinityStable,
}

function toPoolType(type: AggregatorPoolType): PoolType {
  return POOL_TYPE_MAP[type] ?? PoolType.V3
}

function toRouteType(pools: AggregatorPoolInfo[]): RouteType {
  if (pools.length === 0) return RouteType.V3
  if (pools.length === 1) return ROUTE_TYPE_MAP[pools[0].type] ?? RouteType.V3
  const types = new Set(pools.map((p) => p.type))
  return types.size === 1 ? ROUTE_TYPE_MAP[pools[0].type] ?? RouteType.V3 : RouteType.MIXED
}

export function deserializeAggregatorResponse(json: AggregatorQuoteResponse, chainId: number, tradeType: TradeType) {
  if (json.error || !json.trades?.length) return undefined

  const best = json.trades[0]
  if (!best?.routes?.length) return undefined

  for (const route of best.routes) {
    if (route.path.length < 2 || route.pools.length !== route.path.length - 1) {
      return undefined
    }
  }

  const firstRoute = best.routes[0]
  const firstPath = firstRoute.path
  const lastPath = firstRoute.path[firstRoute.path.length - 1]

  const inputToken = new Token(
    chainId,
    firstPath[0].address as `0x${string}`,
    firstPath[0].decimals,
    firstPath[0].symbol,
  )
  const outputToken = new Token(chainId, lastPath.address as `0x${string}`, lastPath.decimals, lastPath.symbol)

  const inputAmount = CurrencyAmount.fromRawAmount(inputToken, best.input_amount)
  const outputAmount = CurrencyAmount.fromRawAmount(outputToken, best.output_amount)

  const routes = best.routes.map((route) => {
    const routeTokens = route.path.map((t) => new Token(chainId, t.address as `0x${string}`, t.decimals, t.symbol))
    const routeInputAmount = CurrencyAmount.fromRawAmount(routeTokens[0], route.input_amount)
    const routeOutputAmount = CurrencyAmount.fromRawAmount(routeTokens[routeTokens.length - 1], route.output_amount)
    const routeGasEstimate = BigInt(route.gas_use_estimate ?? '0')

    return {
      type: toRouteType(route.pools),
      pools: route.pools.map((p, i) => ({
        address: p.address as `0x${string}`,
        type: toPoolType(p.type),
        fee: p.fee ?? 0,
        token0: routeTokens[i],
        token1: routeTokens[i + 1],
      })),
      path: routeTokens,
      percent: route.percent,
      inputAmount: routeInputAmount,
      outputAmount: routeOutputAmount,
      gasUseEstimate: routeGasEstimate,
    }
  })

  const gasUseEstimate = BigInt(best.gas_use_estimate ?? '0')

  const trade = {
    tradeType,
    inputAmount,
    outputAmount,
    routes,
    gasUseEstimate,
    // TODO: Remove once GasUseEstimate type fields are made optional.
    // These zero/identity values only exist to satisfy the shared GasUseEstimate type shape.
    // No runtime consumer reads meaningful data from them for aggregator trades.
    // See doc/aggregation-integration/research-gas-fields.md
    gasUseEstimateBase: CurrencyAmount.fromRawAmount(inputToken, 0),
    gasUseEstimateQuote: CurrencyAmount.fromRawAmount(outputToken, 0),
    inputAmountWithGasAdjusted: inputAmount,
    outputAmountWithGasAdjusted: outputAmount,
    priceImpactBps: best.price_impact_bps,
  }

  return {
    type: OrderType.PCS_CLASSIC as const,
    trade,
  }
}

export type AggregatorQuoteOrder = NonNullable<ReturnType<typeof deserializeAggregatorResponse>>
