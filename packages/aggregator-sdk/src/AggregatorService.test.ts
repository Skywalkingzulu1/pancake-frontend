import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { TradeType } from '@pancakeswap/swap-sdk-core'

import { AggregatorService } from './AggregatorService'
import type { AggregatorQuoteParams } from './types'

const WBNB = { address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18, symbol: 'WBNB' }
const USDT = { address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, symbol: 'USDT' }

const BASE_PARAMS: AggregatorQuoteParams = {
  chainId: 56,
  tokenIn: WBNB.address,
  tokenOut: USDT.address,
  amount: '1000000000000000000',
  tradeType: TradeType.EXACT_INPUT,
  wrappedNative: WBNB.address,
  gasPriceWei: '5000000000',
}

function makeSuccessResponse() {
  return {
    trades: [
      {
        trade_type: 'exact_input',
        input_amount: '1000000000000000000',
        output_amount: '300000000000000000000',
        gas_use_estimate: '200000',
        routes: [
          {
            percent: 100,
            input_amount: '1000000000000000000',
            output_amount: '300000000000000000000',
            path: [WBNB, USDT],
            pools: [{ address: '0xPool1', type: 'v3', fee: 500 }],
          },
        ],
      },
    ],
  }
}

describe('AggregatorService', () => {
  let service: AggregatorService
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    service = new AggregatorService('https://aggregator.example.com')
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('should build correct query params for exact-input', async () => {
    let capturedUrl = ''
    globalThis.fetch = vi.fn(async (url: any) => {
      capturedUrl = url.toString()
      return new Response(JSON.stringify(makeSuccessResponse()), { status: 200 })
    }) as any

    await service.getQuote(BASE_PARAMS)

    expect(capturedUrl).toContain('trade_type=exact_input')
    expect(capturedUrl).toContain(`token_in=${WBNB.address}`)
    expect(capturedUrl).toContain(`token_out=${USDT.address}`)
    expect(capturedUrl).toContain('chain_id=56')
    expect(capturedUrl).toContain('amount=1000000000000000000')
  })

  it('should build correct query params for exact-output', async () => {
    let capturedUrl = ''
    globalThis.fetch = vi.fn(async (url: any) => {
      capturedUrl = url.toString()
      return new Response(JSON.stringify(makeSuccessResponse()), { status: 200 })
    }) as any

    await service.getQuote({ ...BASE_PARAMS, tradeType: TradeType.EXACT_OUTPUT })

    expect(capturedUrl).toContain('trade_type=exact_output')
  })

  it('should default gas_price_wei to "0" when not provided', async () => {
    let capturedUrl = ''
    globalThis.fetch = vi.fn(async (url: any) => {
      capturedUrl = url.toString()
      return new Response(JSON.stringify(makeSuccessResponse()), { status: 200 })
    }) as any

    await service.getQuote({ ...BASE_PARAMS, gasPriceWei: undefined })

    expect(capturedUrl).toContain('gas_price_wei=0')
  })

  it('should pass abort signal to fetch', async () => {
    let capturedSignal: AbortSignal | undefined
    globalThis.fetch = vi.fn(async (_url: any, opts: any) => {
      capturedSignal = opts?.signal
      return new Response(JSON.stringify(makeSuccessResponse()), { status: 200 })
    }) as any

    const controller = new AbortController()
    await service.getQuote(BASE_PARAMS, controller.signal)

    expect(capturedSignal).toBe(controller.signal)
  })

  it('should return order on success', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(makeSuccessResponse()), { status: 200 })
    }) as any

    const result = await service.getQuote(BASE_PARAMS)

    expect(result).toBeDefined()
    expect(result!.trade.inputAmount.quotient.toString()).toBe('1000000000000000000')
  })

  it('should return undefined when response has no valid trades', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ trades: [] }), { status: 200 })
    }) as any

    const result = await service.getQuote(BASE_PARAMS)
    expect(result).toBeUndefined()
  })

  it('should throw on non-ok HTTP status', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response('', { status: 500 })
    }) as any

    await expect(service.getQuote(BASE_PARAMS)).rejects.toThrow('Aggregator error: 500')
  })

  it('should throw on response with error field', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: 'No liquidity' }), { status: 200 })
    }) as any

    await expect(service.getQuote(BASE_PARAMS)).rejects.toThrow('Aggregator: No liquidity')
  })

  it('should throw on network failure', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }) as any

    await expect(service.getQuote(BASE_PARAMS)).rejects.toThrow('Failed to fetch')
  })
})
