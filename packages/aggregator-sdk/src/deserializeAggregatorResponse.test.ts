import { describe, expect, it } from 'vitest'
import { OrderType } from '@pancakeswap/price-api-sdk'
import { PoolType, RouteType } from '@pancakeswap/smart-router'
import { TradeType } from '@pancakeswap/swap-sdk-core'

import { deserializeAggregatorResponse } from './deserializeAggregatorResponse'
import type { AggregatorQuoteResponse } from './types'

const WBNB = { address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18, symbol: 'WBNB' }
const USDT = { address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, symbol: 'USDT' }
const USDC = { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18, symbol: 'USDC' }
const DAI = { address: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', decimals: 18, symbol: 'DAI' }

function makeSingleRouteResponse(overrides?: Partial<AggregatorQuoteResponse>): AggregatorQuoteResponse {
  return {
    trades: [
      {
        trade_type: 'exact_input',
        input_amount: '1000000000000000000',
        output_amount: '300000000000000000000',
        gas_use_estimate: '200000',
        gas_use_estimate_usd: '50000000000000000',
        price_impact_bps: 12,
        routes: [
          {
            percent: 100,
            input_amount: '1000000000000000000',
            output_amount: '300000000000000000000',
            path: [WBNB, USDT],
            pools: [{ address: '0xd99c7F6C65857AC913a8f880A4cb84032AB2FC5b', type: 'v3', fee: 500 }],
          },
        ],
      },
    ],
    ...overrides,
  }
}

function makeMultiRouteResponse(): AggregatorQuoteResponse {
  return {
    trades: [
      {
        trade_type: 'exact_input',
        input_amount: '1000000000000000000',
        output_amount: '300000000000000000000',
        gas_use_estimate: '435000',
        price_impact_bps: 5,
        routes: [
          {
            percent: 70,
            input_amount: '700000000000000000',
            output_amount: '210000000000000000000',
            path: [WBNB, USDT],
            pools: [{ address: '0xPoolA', type: 'v3', fee: 500 }],
          },
          {
            percent: 30,
            input_amount: '300000000000000000',
            output_amount: '90000000000000000000',
            path: [WBNB, USDC, USDT],
            pools: [
              { address: '0xPoolB', type: 'v3', fee: 3000 },
              { address: '0xPoolC', type: 'stable', fee: 100 },
            ],
          },
        ],
      },
    ],
  }
}

describe('deserializeAggregatorResponse', () => {
  it('should deserialize a single-route exact-input response', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result).toBeDefined()
    expect(result!.type).toBe(OrderType.PCS_CLASSIC)
    expect(result!.trade.tradeType).toBe(TradeType.EXACT_INPUT)
    expect(result!.trade.inputAmount.quotient.toString()).toBe('1000000000000000000')
    expect(result!.trade.outputAmount.quotient.toString()).toBe('300000000000000000000')
    expect(result!.trade.routes).toHaveLength(1)
    expect(result!.trade.routes[0].percent).toBe(100)
  })

  it('should deserialize a multi-route (split) response', () => {
    const result = deserializeAggregatorResponse(makeMultiRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result).toBeDefined()
    expect(result!.trade.routes).toHaveLength(2)
    expect(result!.trade.routes[0].percent).toBe(70)
    expect(result!.trade.routes[1].percent).toBe(30)
    expect(result!.trade.routes[1].path).toHaveLength(3)
    expect(result!.trade.routes[1].pools).toHaveLength(2)
  })

  it('should deserialize an exact-output response', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_OUTPUT)

    expect(result).toBeDefined()
    expect(result!.trade.tradeType).toBe(TradeType.EXACT_OUTPUT)
  })

  it('should set OrderType to PCS_CLASSIC', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_INPUT)
    expect(result!.type).toBe(OrderType.PCS_CLASSIC)
  })

  it('should construct correct Token objects with chainId, address, decimals, symbol', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_INPUT)

    const inputCur = result!.trade.inputAmount.currency
    expect(inputCur.chainId).toBe(56)
    expect(inputCur.address).toBe(WBNB.address)
    expect(inputCur.decimals).toBe(18)
    expect(inputCur.symbol).toBe('WBNB')

    const outputCur = result!.trade.outputAmount.currency
    expect(outputCur.address).toBe(USDT.address)
    expect(outputCur.symbol).toBe('USDT')
  })

  it('should compute inputAmount and outputAmount as CurrencyAmount from raw strings', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result!.trade.inputAmount.quotient).toBe(1000000000000000000n)
    expect(result!.trade.outputAmount.quotient).toBe(300000000000000000000n)
  })

  it('should map pool types correctly', () => {
    const poolTypes: Array<{ apiType: string; expected: PoolType }> = [
      { apiType: 'v2', expected: PoolType.V2 },
      { apiType: 'v3', expected: PoolType.V3 },
      { apiType: 'stable', expected: PoolType.STABLE },
      { apiType: 'infinityCl', expected: PoolType.InfinityCL },
      { apiType: 'infinityBin', expected: PoolType.InfinityBIN },
      { apiType: 'infinityStable', expected: PoolType.InfinityStable },
    ]

    for (const { apiType, expected } of poolTypes) {
      const resp: AggregatorQuoteResponse = {
        trades: [
          {
            trade_type: 'exact_input',
            input_amount: '1000',
            output_amount: '2000',
            gas_use_estimate: '100',
            routes: [
              {
                percent: 100,
                input_amount: '1000',
                output_amount: '2000',
                path: [WBNB, USDT],
                pools: [{ address: '0xPool', type: apiType as any, fee: 100 }],
              },
            ],
          },
        ],
      }

      const result = deserializeAggregatorResponse(resp, 56, TradeType.EXACT_INPUT)
      expect(result!.trade.routes[0].pools[0].type).toBe(expected)
    }
  })

  it('should default unknown pool type to PoolType.V3', () => {
    const resp: AggregatorQuoteResponse = {
      trades: [
        {
          trade_type: 'exact_input',
          input_amount: '1000',
          output_amount: '2000',
          gas_use_estimate: '100',
          routes: [
            {
              percent: 100,
              input_amount: '1000',
              output_amount: '2000',
              path: [WBNB, USDT],
              pools: [{ address: '0xPool', type: 'unknown_type' as any, fee: 100 }],
            },
          ],
        },
      ],
    }

    const result = deserializeAggregatorResponse(resp, 56, TradeType.EXACT_INPUT)
    expect(result!.trade.routes[0].pools[0].type).toBe(PoolType.V3)
  })

  it('should parse gas_use_estimate as BigInt', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_INPUT)
    expect(result!.trade.gasUseEstimate).toBe(200000n)
  })

  it('should pass through price_impact_bps', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_INPUT)
    expect(result!.trade.priceImpactBps).toBe(12)
  })

  it('should infer route type as single protocol when all pools same type', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_INPUT)
    expect(result!.trade.routes[0].type).toBe(RouteType.V3)
  })

  it('should infer route type as MIXED when pools have different types', () => {
    const result = deserializeAggregatorResponse(makeMultiRouteResponse(), 56, TradeType.EXACT_INPUT)
    expect(result!.trade.routes[1].type).toBe(RouteType.MIXED)
  })

  it('should return undefined when response has error field', () => {
    const result = deserializeAggregatorResponse({ error: 'some error' }, 56, TradeType.EXACT_INPUT)
    expect(result).toBeUndefined()
  })

  it('should return undefined when trades array is empty', () => {
    const result = deserializeAggregatorResponse({ trades: [] }, 56, TradeType.EXACT_INPUT)
    expect(result).toBeUndefined()
  })

  it('should return undefined when trades is undefined', () => {
    const result = deserializeAggregatorResponse({}, 56, TradeType.EXACT_INPUT)
    expect(result).toBeUndefined()
  })

  it('should return undefined when best trade has no routes', () => {
    const result = deserializeAggregatorResponse(
      {
        trades: [
          {
            trade_type: 'exact_input',
            input_amount: '1000',
            output_amount: '2000',
            gas_use_estimate: '100',
            routes: [],
          },
        ],
      },
      56,
      TradeType.EXACT_INPUT,
    )
    expect(result).toBeUndefined()
  })

  it('should handle route with single hop (1 pool, 2 tokens)', () => {
    const result = deserializeAggregatorResponse(makeSingleRouteResponse(), 56, TradeType.EXACT_INPUT)
    expect(result!.trade.routes[0].path).toHaveLength(2)
    expect(result!.trade.routes[0].pools).toHaveLength(1)
  })

  it('should handle route with many hops', () => {
    const CAKE = { address: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', decimals: 18, symbol: 'CAKE' }
    const resp: AggregatorQuoteResponse = {
      trades: [
        {
          trade_type: 'exact_input',
          input_amount: '1000',
          output_amount: '5000',
          gas_use_estimate: '500000',
          routes: [
            {
              percent: 100,
              input_amount: '1000',
              output_amount: '5000',
              path: [WBNB, USDC, CAKE, USDT],
              pools: [
                { address: '0xP1', type: 'v3', fee: 500 },
                { address: '0xP2', type: 'v2' },
                { address: '0xP3', type: 'stable', fee: 100 },
              ],
            },
          ],
        },
      ],
    }

    const result = deserializeAggregatorResponse(resp, 56, TradeType.EXACT_INPUT)
    expect(result!.trade.routes[0].path).toHaveLength(4)
    expect(result!.trade.routes[0].pools).toHaveLength(3)
  })

  it('should handle missing optional fields', () => {
    const resp: AggregatorQuoteResponse = {
      trades: [
        {
          trade_type: 'exact_input',
          input_amount: '1000',
          output_amount: '2000',
          gas_use_estimate: '100',
          routes: [
            {
              percent: 100,
              input_amount: '1000',
              output_amount: '2000',
              path: [WBNB, USDT],
              pools: [{ address: '0xPool', type: 'v3', fee: 500 }],
            },
          ],
        },
      ],
    }

    const result = deserializeAggregatorResponse(resp, 56, TradeType.EXACT_INPUT)
    expect(result).toBeDefined()
    expect(result!.trade.priceImpactBps).toBeUndefined()
    expect(result!.trade.gasUseEstimate).toBe(100n)
  })

  it('should assign pool token0/token1 from adjacent path tokens', () => {
    const result = deserializeAggregatorResponse(makeMultiRouteResponse(), 56, TradeType.EXACT_INPUT)

    const route1 = result!.trade.routes[1]
    expect(route1.pools[0].token0.symbol).toBe('WBNB')
    expect(route1.pools[0].token1.symbol).toBe('USDC')
    expect(route1.pools[1].token0.symbol).toBe('USDC')
    expect(route1.pools[1].token1.symbol).toBe('USDT')
  })

  it('should return undefined when route path has fewer than 2 tokens', () => {
    const resp: AggregatorQuoteResponse = {
      trades: [
        {
          trade_type: 'exact_input',
          input_amount: '1000',
          output_amount: '2000',
          gas_use_estimate: '100',
          routes: [
            {
              percent: 100,
              input_amount: '1000',
              output_amount: '2000',
              path: [WBNB],
              pools: [],
            },
          ],
        },
      ],
    }
    expect(deserializeAggregatorResponse(resp, 56, TradeType.EXACT_INPUT)).toBeUndefined()
  })

  it('should return undefined when pools.length !== path.length - 1', () => {
    const resp: AggregatorQuoteResponse = {
      trades: [
        {
          trade_type: 'exact_input',
          input_amount: '1000',
          output_amount: '2000',
          gas_use_estimate: '100',
          routes: [
            {
              percent: 100,
              input_amount: '1000',
              output_amount: '2000',
              path: [WBNB, USDT],
              pools: [
                { address: '0xP1', type: 'v3', fee: 500 },
                { address: '0xP2', type: 'v3', fee: 500 },
              ],
            },
          ],
        },
      ],
    }
    expect(deserializeAggregatorResponse(resp, 56, TradeType.EXACT_INPUT)).toBeUndefined()
  })
})

function makeSplitRouteResponse(): AggregatorQuoteResponse {
  return {
    trades: [
      {
        trade_type: 'exact_input',
        input_amount: '12000000000000000000',
        output_amount: '18958188605765097',
        gas_use_estimate: '1175000',
        price_impact_bps: 3,
        routes: [
          {
            percent: 30,
            input_amount: '3600000000000000000',
            output_amount: '5684905300861810',
            gas_use_estimate: '370000',
            path: [USDT, USDC, WBNB],
            pools: [
              { address: '0xEc6557348085Aa57C72514D67070dC863C0a5A8c', type: 'v3', fee: 500 },
              { address: '0xd99c7F6C65857AC913a8f880A4cb84032AB2FC5b', type: 'v3', fee: 500 },
            ],
          },
          {
            percent: 40,
            input_amount: '4800000000000000000',
            output_amount: '7591220267352993',
            gas_use_estimate: '435000',
            path: [USDT, USDC, WBNB],
            pools: [
              { address: '0x3EFebC418efB585248A0D2140cfb87aFcc2C63DD', type: 'v3', fee: 2500 },
              { address: '0xd99c7F6C65857AC913a8f880A4cb84032AB2FC5b', type: 'v3', fee: 500 },
            ],
          },
          {
            percent: 30,
            input_amount: '3600000000000000000',
            output_amount: '5682063037550294',
            gas_use_estimate: '370000',
            path: [USDT, DAI, WBNB],
            pools: [
              { address: '0xf6f5CE9a91Dd4FAe2d2eD92E25F2A4dc8564F174', type: 'stable', fee: 100 },
              { address: '0xc7c3cCCE4FA25700fD5574DA7E200ae28BBd36A3', type: 'v3', fee: 500 },
            ],
          },
        ],
      },
    ],
  }
}

describe('split route deserialization', () => {
  it('should deserialize a 3-way split route', () => {
    const result = deserializeAggregatorResponse(makeSplitRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result).toBeDefined()
    expect(result!.trade.routes).toHaveLength(3)
    expect(result!.trade.inputAmount.quotient.toString()).toBe('12000000000000000000')
    expect(result!.trade.outputAmount.quotient.toString()).toBe('18958188605765097')
  })

  it('should preserve per-route percentages', () => {
    const result = deserializeAggregatorResponse(makeSplitRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result!.trade.routes[0].percent).toBe(30)
    expect(result!.trade.routes[1].percent).toBe(40)
    expect(result!.trade.routes[2].percent).toBe(30)
  })

  it('should parse per-route gas estimates', () => {
    const result = deserializeAggregatorResponse(makeSplitRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result!.trade.routes[0].gasUseEstimate).toBe(370000n)
    expect(result!.trade.routes[1].gasUseEstimate).toBe(435000n)
    expect(result!.trade.routes[2].gasUseEstimate).toBe(370000n)
  })

  it('should handle different intermediate tokens across routes', () => {
    const result = deserializeAggregatorResponse(makeSplitRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result!.trade.routes[0].path[1].symbol).toBe('USDC')
    expect(result!.trade.routes[1].path[1].symbol).toBe('USDC')
    expect(result!.trade.routes[2].path[1].symbol).toBe('DAI')
  })

  it('should assign pool token0/token1 from adjacent path tokens', () => {
    const result = deserializeAggregatorResponse(makeSplitRouteResponse(), 56, TradeType.EXACT_INPUT)

    const r0 = result!.trade.routes[0]
    expect(r0.pools[0].token0.symbol).toBe('USDT')
    expect(r0.pools[0].token1.symbol).toBe('USDC')
    expect(r0.pools[1].token0.symbol).toBe('USDC')
    expect(r0.pools[1].token1.symbol).toBe('WBNB')

    const r2 = result!.trade.routes[2]
    expect(r2.pools[0].token0.symbol).toBe('USDT')
    expect(r2.pools[0].token1.symbol).toBe('DAI')
    expect(r2.pools[1].token0.symbol).toBe('DAI')
    expect(r2.pools[1].token1.symbol).toBe('WBNB')
  })

  it('should infer route type independently per route', () => {
    const result = deserializeAggregatorResponse(makeSplitRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result!.trade.routes[0].type).toBe(RouteType.V3)
    expect(result!.trade.routes[1].type).toBe(RouteType.V3)
    expect(result!.trade.routes[2].type).toBe(RouteType.MIXED)
  })

  it('should use trade-level gas estimate for the trade object', () => {
    const result = deserializeAggregatorResponse(makeSplitRouteResponse(), 56, TradeType.EXACT_INPUT)
    expect(result!.trade.gasUseEstimate).toBe(1175000n)
  })

  it('should default per-route gas estimate to 0 when absent', () => {
    const resp = makeSplitRouteResponse()
    delete (resp.trades![0].routes[0] as any).gas_use_estimate
    const result = deserializeAggregatorResponse(resp, 56, TradeType.EXACT_INPUT)
    expect(result!.trade.routes[0].gasUseEstimate).toBe(0n)
  })
})
