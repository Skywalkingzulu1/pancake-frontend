import { ChainId } from '@pancakeswap/chains'
import { Native } from '@pancakeswap/sdk'
import { Token } from '@pancakeswap/swap-sdk-core'
import { FeeAmount } from '@pancakeswap/v3-sdk'
import { describe, expect, it } from 'vitest'
import { defineFarmV3ConfigsFromUniversalFarm } from './defineFarmV3Configs'

const baseWeth = Native.onChain(ChainId.BASE).wrapped
const creator = new Token(ChainId.BASE, '0x19b49021d1FC623e98d7c21085E53A788Ba3281c', 18, 'CREATOR', 'Creator Token')
const usdc = new Token(ChainId.BASE, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 6, 'USDC', 'USD Coin')

describe('defineFarmV3ConfigsFromUniversalFarm', () => {
  it('filters out negative pids', () => {
    const configs = defineFarmV3ConfigsFromUniversalFarm([
      {
        pid: -1,
        chainId: ChainId.BASE,
        lpAddress: '0x19b49021d1FC623e98d7c21085E53A788Ba3281c',
        token0: creator,
        token1: baseWeth,
        feeAmount: FeeAmount.MEDIUM,
      },
    ] as any)

    expect(configs).toEqual([])
  })

  it('keeps pid 0 farms', () => {
    const configs = defineFarmV3ConfigsFromUniversalFarm([
      {
        pid: 0,
        chainId: ChainId.BASE,
        lpAddress: '0x4200000000000000000000000000000000000006',
        token0: baseWeth,
        token1: usdc,
        feeAmount: FeeAmount.LOW,
      },
    ] as any)

    expect(configs).toHaveLength(1)
    expect(configs[0]?.pid).toBe(0)
  })
})
