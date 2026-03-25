import { TradeType } from '@pancakeswap/swap-sdk-core'

import { deserializeAggregatorResponse, type AggregatorQuoteOrder } from './deserializeAggregatorResponse'
import type { AggregatorQuoteParams, AggregatorQuoteResponse } from './types'

export class AggregatorService {
  private readonly baseUrl: string

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl
  }

  async getQuote(params: AggregatorQuoteParams, signal?: AbortSignal): Promise<AggregatorQuoteOrder | undefined> {
    const qs = new URLSearchParams({
      chain_id: String(params.chainId),
      token_in: params.tokenIn,
      token_out: params.tokenOut,
      amount: params.amount,
      trade_type: params.tradeType === TradeType.EXACT_INPUT ? 'exact_input' : 'exact_output',
      wrapped_native: params.wrappedNative,
      gas_price_wei: params.gasPriceWei ?? '0',
    })

    const res = await fetch(`${this.baseUrl}/api/v1/quote?${qs}`, {
      method: 'GET',
      signal,
      headers: { Accept: 'application/json' },
    })

    if (!res.ok) {
      throw new Error(`Aggregator error: ${res.status}`)
    }

    const json = (await res.json()) as AggregatorQuoteResponse
    if (json.error) {
      throw new Error(`Aggregator: ${json.error}`)
    }

    return deserializeAggregatorResponse(json, params.chainId, params.tradeType)
  }
}
