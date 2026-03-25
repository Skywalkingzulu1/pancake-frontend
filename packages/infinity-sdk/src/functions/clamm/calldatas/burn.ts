import { encodeFunctionData, Hex } from 'viem'
import { CLPositionManagerAbi } from '../../../abis'
import { ACTIONS } from '../../../constants/actions'
import { CLPositionConfig } from '../../../types'
import { encodeCLPoolParameters } from '../../../utils'
import { ActionsPlanner } from '../../../utils/ActionsPlanner'

export const encodeCLPositionManagerBurnCalldata = (
  tokenId: bigint,
  positionConfig: CLPositionConfig,
  amount0Min: bigint,
  amount1Min: bigint,
  hookData: Hex = '0x',
  deadline: bigint
) => {
  const planner = new ActionsPlanner()

  // Pass raw PositionConfig (not encoded) - the ActionsPlanner will encode it
  // Note: The PositionConfig should have the poolKey.parameters already encoded via encodeCLPoolParameters
  const rawPositionConfig = {
    poolKey: {
      ...positionConfig.poolKey,
      parameters: encodeCLPoolParameters(positionConfig.poolKey.parameters),
    },
    tickLower: positionConfig.tickLower,
    tickUpper: positionConfig.tickUpper,
  }

  planner.add(ACTIONS.CL_BURN_POSITION, [tokenId, rawPositionConfig, amount0Min, amount1Min, hookData])
  const calls = planner.finalizeModifyLiquidityWithClose(positionConfig.poolKey)

  return encodeFunctionData({
    abi: CLPositionManagerAbi,
    functionName: 'modifyLiquidities',
    args: [calls, deadline],
  })
}
