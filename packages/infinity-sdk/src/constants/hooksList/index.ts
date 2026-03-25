import { ChainId } from '@pancakeswap/chains'
import { bscDynamicHooks, bscHooksList, bscWhitelistLabeledHooks } from './bsc'
import { bscTestnetDynamicHooks, bscTestnetHooksList } from './bscTestnet'
import { baseDynamicHooks, baseHooksList } from './base'

export const hooksList: { [key in ChainId]?: any[] } = {
  [ChainId.BSC]: bscHooksList,
  [ChainId.BSC_TESTNET]: bscTestnetHooksList,
  [ChainId.BASE]: baseHooksList,
  [ChainId.SEPOLIA]: [],
  [ChainId.MONAD_MAINNET]: [], // TODO: Add hooks when Infinity deploys on Monad
  [ChainId.ARBITRUM_ONE]: [], // TODO: Add hooks when Infinity deploys on Arbitrum
}

export const dynamicHooksList: { [key in ChainId]?: any[] } = {
  [ChainId.BSC]: bscDynamicHooks,
  [ChainId.BSC_TESTNET]: bscTestnetDynamicHooks,
  [ChainId.BASE]: baseDynamicHooks,
  [ChainId.SEPOLIA]: [],
  [ChainId.MONAD_MAINNET]: [],
  [ChainId.ARBITRUM_ONE]: [],
}

export const whitelistLabeledHooksList: { [key in ChainId]?: any[] } = {
  [ChainId.BSC]: bscWhitelistLabeledHooks,
  [ChainId.BSC_TESTNET]: [],
  [ChainId.BASE]: [],
  [ChainId.SEPOLIA]: [],
  [ChainId.MONAD_MAINNET]: [],
  [ChainId.ARBITRUM_ONE]: [],
}

export function findHook(hook: string, chainId: ChainId) {
  const list = hooksList[chainId as keyof typeof hooksList]
  return list?.find((x) => x.address === hook)
}

export * from './dynamicFeeHook'
