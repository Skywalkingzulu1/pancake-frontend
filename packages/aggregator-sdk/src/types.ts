import type { TradeType } from '@pancakeswap/swap-sdk-core'

export interface AggregatorQuoteParams {
  chainId: number
  tokenIn: string
  tokenOut: string
  amount: string
  tradeType: TradeType
  wrappedNative: string
  gasPriceWei?: string
}

export interface AggregatorTokenInfo {
  address: string
  decimals: number
  symbol: string
}

export type AggregatorPoolType = 'v2' | 'v3' | 'stable' | 'infinityBin' | 'infinityCl' | 'infinityStable'

export interface AggregatorPoolInfo {
  address: string
  type: AggregatorPoolType
  fee?: number
}

export interface AggregatorRoute {
  percent: number
  input_amount: string
  output_amount: string
  gas_use_estimate?: string
  path: AggregatorTokenInfo[]
  pools: AggregatorPoolInfo[]
}

export interface AggregatorTradeRow {
  trade_type: string
  input_amount: string
  output_amount: string
  gas_use_estimate: string
  gas_use_estimate_usd?: string
  price_impact_bps?: number
  routes: AggregatorRoute[]
}

export interface AggregatorQuoteResponse {
  error?: string
  trades?: AggregatorTradeRow[]
}
