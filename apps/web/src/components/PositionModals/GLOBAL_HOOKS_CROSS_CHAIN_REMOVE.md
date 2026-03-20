# Cross-chain remove (Position Modals)

## Hooks

| Purpose | Module |
|--------|--------|
| V2 burn + chain snapshot | `state/burn/useDerivedBurnInfoByChain.ts` — `useDerivedBurnInfoByChain`, types `DerivedBurnChainSnapshot`, `UseDerivedBurnInfoByChainOptions` |
| Stable burn + chain snapshot | `views/RemoveLiquidity/RemoveStableLiquidity/hooks/useStableDerivedBurnInfoByChain.ts` — `useStableDerivedBurnInfoByChain`, types `StableDerivedBurnChainSnapshot`, `UseStableDerivedBurnInfoByChainOptions` |

Classic remove pages (no cross-chain) use:

- `state/burn/hooks.ts` — `useDerivedBurnInfo` (alongside `useDerivedBurnInfoByChain` in `state/burn/`)
- `views/.../useStableDerivedBurnInfo.ts` — `useStableDerivedBurnInfo` (alongside `useStableDerivedBurnInfoByChain` in the same folder)

## Consumers

- `V2OrSS/Remove/V2PositionRemove.tsx` → `useDerivedBurnInfoByChain`
- `V2OrSS/Remove/SSPositionRemove.tsx` → `useStableDerivedBurnInfoByChain`

See **`GLOBAL_POSITION_CROSS_CHAIN_REFACTOR.md`** for the refactor rationale and migration notes.
