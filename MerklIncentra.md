# Merkl & Incentra Rewards in PositionModals Harvest Tab

> **Issue**: [PAN-11082](https://linear.app/pancakeswap/issue/PAN-11082/cannot-include-merkleincentra-harvest)
> **Reference**: [V3 Liquidity Detail Page](https://pancakeswap.finance/liquidity/20505) already shows Merkl rewards via `MerklSection`

## Decisions

- **Option B** chosen: lightweight card design matching existing `UnclaimedFeesDisplay` / `FarmingRewardsDisplay` pattern (`LightGreyCard` + `PreTitle` + inline action button).
- **StableSwap pool address**: use `stableSwapAddress` with fallback to `lpAddress`.
- **HarvestPositionsModal**: NOT touched — changes scoped to `PositionModals` Harvest tab only.

---

## 1. Problem Statement

The **Harvest tab** inside `PositionModals` (`apps/web/src/components/PositionModals/`) only displays:
- **Unclaimed LP fees** (V3, Infinity CL)
- **Farming rewards** (CAKE from MasterChefV3 / Infinity farms / bCake)

Users with Merkl or Incentra rewards cannot see or claim them from the Harvest tab. They must navigate to the full position detail page (V3 liquidity view, Infinity position view) or go to external sites to discover and claim those rewards.

---

## 2. Current Architecture

### 2.1 PositionModals Harvest Components

| Protocol | Component | Shows Fees | Shows Farm (CAKE) | Shows Merkl/Incentra |
|----------|-----------|------------|-------------------|---------------------|
| **V3** | `V3/Harvest/index.tsx` | Yes | Yes (if staked in MCV3) | **No** |
| **Infinity CL** | `Infinity/Harvest/InfinityCLPositionHarvest.tsx` | Yes | Yes | **No** |
| **Infinity Bin** | `Infinity/Harvest/InfinityBinPositionHarvest.tsx` | No | Yes | **No** |
| **V2 / Stable** | `V2OrSS/Harvest/V2OrSSPositionHarvest.tsx` | No | Yes (CAKE) | **No** |
| **InfinitySTABLE** | No Harvest tab | — | — | — |

### 2.2 Existing Merkl Integration (outside PositionModals)

- **`components/Merkl/MerklSection.tsx`** — self-contained UI: reward list + Claim button
- **`hooks/useMerkl.tsx`** → `useMerklInfo(poolAddress)` — fetches pool opportunities + user rewards
- **`hooks/useMerkl.tsx`** → `useMerkl(poolAddress)` — wraps `useMerklInfo` + `claimTokenReward()` via Angle distributor contract
- Displayed on: V3 liquidity detail page (`LiquidityView.tsx`), Infinity CL/Bin detail pages

**Merkl claim is in-app** via `AngleProtocolDistributor.claim()` — supported chains: ETH, BSC, Linea, Base, Arbitrum, Monad, zkSync.

### 2.3 Existing Incentra Integration (outside PositionModals)

- **`components/Incentra/IncentraTag.tsx`** — tag badge only (no claim UI)
- **`hooks/useIncentra.tsx`** → `useIncentraInfo(poolAddress)` — checks if pool has active Incentra campaigns
- **No in-app claim** — users are directed to `https://incentra.brevis.network/dashboard/`

**Incentra claim is external** — the frontend only shows APR and a link.

---

## 3. Protocol Support Matrix

### Merkl

| Protocol | Supported | Merkl Path | Pool ID Source |
|----------|-----------|------------|----------------|
| V3 (CLAMM) | Yes | `CLAMM` | `poolAddress` (EVM address) |
| V2 | Yes | `ERC20` | `lpAddress` |
| StableSwap | Yes | `ERC20` | `lpAddress` |
| Infinity CL | Yes | `CLAMM` | `poolId` (bytes32 from `getPoolId(poolKey)`) |
| Infinity Bin | Yes | `CLAMM` | `poolId` (bytes32 from `getPoolId(poolKey)`) |

Supported chains: Ethereum, BSC, Base, Arbitrum, Linea, zkSync, Monad (`merklSupportedChainId`).

### Incentra

| Protocol | Campaign Type ID | Pool ID Source |
|----------|-----------------|----------------|
| V3 (CLAMM) | `3` (`PANCAKE_V3`) | `lpAddress` |
| V2 | `4` (`PANCAKE_V2`) | `lpAddress` |
| StableSwap | `4` (`PANCAKE_V2`) | `lpAddress` |
| Infinity CL | `8` (`PANCAKE_V4_CL`) | `poolId` (bytes32) |
| Infinity Bin | Matched by `poolId` | `poolId` (bytes32) |

Supported chains: All EVM chains in `supportedChainIdV4` (BSC, ETH, Base, OPBNB, zkSync, Linea, Arbitrum, Monad).

### InfinitySTABLE

Neither Merkl nor Incentra has campaign types for InfinitySTABLE. The Harvest tab is already excluded for this protocol. **No changes needed.**

---

## 4. Proposed Implementation

### 4.1 Overview

Add Merkl and Incentra reward sections below existing Farming Rewards in each Harvest component. The implementation strategy differs by provider:

- **Merkl**: Show reward amounts + in-app **Claim** button (reuse existing `MerklSection` or build a lighter variant)
- **Incentra**: Show indicator + external **Claim on Incentra** link (no in-app claim available)

### 4.2 Shared Component: `ExternalRewardsDisplay`

Create a new shared component at `PositionModals/shared/ExternalRewardsDisplay.tsx` that can render both Merkl and Incentra sections in the Harvest tab.

```tsx
// apps/web/src/components/PositionModals/shared/ExternalRewardsDisplay.tsx

interface ExternalRewardsDisplayProps {
  poolAddress?: string
  poolProtocol?: Protocol
  chainId?: number
  disabled: boolean
  outRange: boolean
  notEnoughLiquidity: boolean
  hideButtons?: boolean
}
```

This component would internally compose:
1. **Merkl subsection** — uses `useMerkl(poolAddress)` → renders reward tokens + Claim button
2. **Incentra subsection** — uses `useIncentraInfo(poolAddress)` → renders campaign info + external link

### 4.3 Option A: Embed `MerklSection` Directly (Quick Win)

Import the existing `MerklSection` from `components/Merkl/MerklSection.tsx` into each Harvest component. This is the fastest path and maintains consistency with the detail pages.

**Pros**: Minimal code, reuses battle-tested component, consistent UX with detail pages.
**Cons**: `MerklSection` includes warnings (out-of-range, $20 min) that may be redundant in a modal context where space is limited.

### 4.4 Option B: New Lightweight `ExternalRewardsDisplay` (Recommended)

Build a purpose-fit component that integrates cleanly with the existing Harvest tab design language (`LightGreyCard`, `PreTitle`, action buttons).

**Pros**: Matches Harvest tab visual consistency, better space efficiency in modal, can combine Merkl + Incentra into one cohesive section.
**Cons**: More code to write and maintain.

### 4.5 Data Flow

```
┌─────────────────────────────────┐
│     Harvest Tab Component       │
│  (V3 / InfinityCL / Bin / V2)  │
├─────────────────────────────────┤
│  UnclaimedFeesDisplay           │  ← existing
│  FarmingRewardsDisplay          │  ← existing
│  ─────────────────────────────  │
│  MerklRewardsDisplay  (NEW)     │  ← useMerkl(poolAddress)
│    → reward tokens + Claim btn  │     claimTokenReward()
│  IncentraRewardsDisplay (NEW)   │  ← useIncentraInfo(poolAddress)
│    → campaign info + ext. link  │     link to incentra.brevis.network
└─────────────────────────────────┘
```

---

## 5. Implementation Plan

### Step 1: Create shared `MerklRewardsDisplay` component

**File**: `apps/web/src/components/PositionModals/shared/MerklRewardsDisplay.tsx`

Uses `useMerkl(poolAddress)` to:
- Check if pool has active Merkl campaigns (`hasMerkl`)
- Fetch unclaimed rewards per token (`rewardsPerToken`)
- Provide claim action (`claimTokenReward`)

UI pattern should match `FarmingRewardsDisplay`:
- `LightGreyCard` container with `PreTitle "Merkl Rewards"`
- List of reward tokens with `CurrencyLogo` + amount
- **Claim** button (calls `claimTokenReward()`)
- Optional: warning for out-of-range / <$20 liquidity

**Props**:
```tsx
interface MerklRewardsDisplayProps {
  poolAddress?: string
  poolProtocol?: Protocol
  chainId?: number
  disabled: boolean       // e.g. not own position, wrong network
  outRange?: boolean      // some Merkl campaigns don't reward out-of-range
  notEnoughLiquidity?: boolean  // < $20 USD
  hideButton?: boolean    // when network switch is needed
}
```

### Step 2: Create shared `IncentraRewardsDisplay` component

**File**: `apps/web/src/components/PositionModals/shared/IncentraRewardsDisplay.tsx`

Uses `useIncentraInfo(poolAddress)` to:
- Check if pool has active Incentra campaigns (`hasIncentra`)
- Get campaign type and APR

UI:
- `LightGreyCard` container with `PreTitle "Incentra Rewards"`
- Show reward token symbol and APR if available
- **"Claim on Incentra"** link button → `getIncentraLink(...)` or `INCENTRA_USER_LINK`
- Message: "Incentra rewards are claimed on Incentra's website"

**Props**:
```tsx
interface IncentraRewardsDisplayProps {
  poolAddress?: string
  chainId?: number
  disabled: boolean
  hideButton?: boolean
}
```

### Step 3: Integrate into each Harvest component

For each protocol's Harvest component, add the new displays below existing sections:

#### V3 (`V3/Harvest/index.tsx`)

```tsx
// After FarmingRewardsDisplay section:
<MerklRewardsDisplay
  poolAddress={poolInfo.lpAddress}
  poolProtocol={Protocol.V3}
  chainId={chainId}
  disabled={needsSwitchNetwork}
  outRange={/* derive from position tick vs pool tick */}
  notEnoughLiquidity={/* derive from fiat value of liquidity */}
  hideButton={needsSwitchNetwork}
/>
<IncentraRewardsDisplay
  poolAddress={poolInfo.lpAddress}
  chainId={chainId}
  disabled={needsSwitchNetwork}
  hideButton={needsSwitchNetwork}
/>
```

**Required data for V3 `outRange`**: use `useDerivedPositionInfo` which is already imported → check `pool.tickCurrent` vs `position.tickLower`/`tickUpper`.

**Required data for V3 `notEnoughLiquidity`**: need to compute fiat value of liquidity position. Can use `useCurrencyUsdPrice` for token0/token1 (already available) and multiply by position amounts.

#### Infinity CL (`Infinity/Harvest/InfinityCLPositionHarvest.tsx`)

```tsx
// Pool address for Merkl/Incentra is the poolId (bytes32)
const poolAddressForRewards = poolId

<MerklRewardsDisplay
  poolAddress={poolAddressForRewards}
  poolProtocol={Protocol.InfinityCL}
  chainId={chainId}
  disabled={needsSwitchNetwork}
  outRange={/* derive from position tick range */}
  notEnoughLiquidity={/* derive from fiat value */}
  hideButton={needsSwitchNetwork}
/>
<IncentraRewardsDisplay
  poolAddress={poolAddressForRewards}
  chainId={chainId}
  disabled={needsSwitchNetwork}
  hideButton={needsSwitchNetwork}
/>
```

**Note**: Infinity positions use `poolId` (bytes32 from `getPoolId(poolKey)`) as the pool identifier for Merkl. The existing `useMerklInfo` compares via `isAddressEqual(opportunity.identifier, poolAddress)` which should handle this, but verify that Merkl API returns bytes32 identifiers for Infinity pools.

#### Infinity Bin (`Infinity/Harvest/InfinityBinPositionHarvest.tsx`)

Same as Infinity CL but `outRange` is determined by bin position status.

#### V2 / StableSwap (`V2OrSS/Harvest/V2OrSSPositionHarvest.tsx`)

```tsx
<MerklRewardsDisplay
  poolAddress={poolInfo.lpAddress}
  poolProtocol={poolInfo.protocol}
  chainId={chainId}
  disabled={needsSwitchNetwork}
  outRange={false}  // V2/Stable don't have range concept
  notEnoughLiquidity={false}  // V2/Stable don't have the $20 minimum concern
  hideButton={needsSwitchNetwork}
/>
<IncentraRewardsDisplay
  poolAddress={poolInfo.lpAddress}
  chainId={chainId}
  disabled={needsSwitchNetwork}
  hideButton={needsSwitchNetwork}
/>
```

### Step 4: Handle `poolAddress` resolution per protocol

Different protocols provide pool addresses differently. Create a helper or handle inline:

| Protocol | Pool Address for Merkl/Incentra | Source |
|----------|---------------------------------|--------|
| V3 | `poolInfo.lpAddress` | `PoolInfo.lpAddress` |
| Infinity CL | `getPoolId(position.poolKey)` | Already computed as `poolId` |
| Infinity Bin | `getPoolId(position.poolKey) ?? position.poolId` | Already computed |
| V2 | `poolInfo.lpAddress` | `PoolInfo.lpAddress` |
| Stable | `poolInfo.lpAddress` | `PoolInfo.lpAddress` |

### Step 5 (Optional): Add to `HarvestPositionsModal` (batch harvest)

The batch `HarvestPositionsModal` at `components/HarvestPositionsModal/` currently only harvests farm (CAKE) rewards. Consider:
- Adding Merkl claim to the batch harvest flow via `claimTokenReward()` from `useMerkl`
- Adding Incentra info/link in the modal
- This is a **separate scope** and can be done as a follow-up

---

## 6. Key Considerations

### 6.1 Merkl API Rate Limiting

`useMerklInfo` fires two queries:
1. `fetchMerklPools` — all PancakeSwap Merkl opportunities (shared across all pools)
2. `fetchMerkl-${chainId}-${account}` — user-specific rewards per chain

Both use React Query with `FAST_INTERVAL` stale time. Opening multiple Harvest tabs in succession should reuse cached data. No additional rate limiting concerns.

### 6.2 Incentra — No User Rewards Endpoint

Unlike Merkl, Incentra does not provide a user rewards endpoint in the frontend. The frontend only checks if a pool has active campaigns. The Incentra section should:
- Show that rewards are available for this pool
- Link to the Incentra dashboard for claiming
- Not attempt to display specific unclaimed amounts

### 6.3 Network Switch Handling

All Harvest components already handle `needsSwitchNetwork`. Merkl and Incentra displays should:
- Hide claim/action buttons when `needsSwitchNetwork` is true (`hideButton` prop)
- The existing "Switch Network" button at the bottom covers all actions

### 6.4 Empty State

If neither Merkl nor Incentra has rewards for a pool:
- Components return `null` — no extra UI shown
- `useMerkl` returns `{ hasMerkl: false, rewardsPerToken: [] }` → `MerklRewardsDisplay` renders nothing
- `useIncentraInfo` returns `{ hasIncentra: false }` → `IncentraRewardsDisplay` renders nothing

### 6.5 Out-of-Range & Minimum Liquidity Warnings

For Merkl, these warnings are important:
- **Out-of-range**: Some campaigns don't reward out-of-range positions. The Harvest tab should indicate this.
- **< $20 liquidity**: Positions below $20 USD value are not eligible. Show warning.

Both are already handled in `MerklSection.tsx` and should be preserved in the new component.

### 6.6 Solana Positions

Merkl and Incentra are **EVM-only**. The `SolanaHarvestPanel` in `HarvestPositionsModal` should not be affected. No changes needed for Solana.

---

## 7. File Changes Summary

### New Files
| File | Purpose |
|------|---------|
| `components/PositionModals/shared/MerklRewardsDisplay.tsx` | Merkl rewards UI for Harvest tab |
| `components/PositionModals/shared/IncentraRewardsDisplay.tsx` | Incentra rewards UI for Harvest tab |

### Modified Files
| File | Change |
|------|--------|
| `components/PositionModals/V3/Harvest/index.tsx` | Add `MerklRewardsDisplay` + `IncentraRewardsDisplay` |
| `components/PositionModals/Infinity/Harvest/InfinityCLPositionHarvest.tsx` | Add `MerklRewardsDisplay` + `IncentraRewardsDisplay` |
| `components/PositionModals/Infinity/Harvest/InfinityBinPositionHarvest.tsx` | Add `MerklRewardsDisplay` + `IncentraRewardsDisplay` |
| `components/PositionModals/V2OrSS/Harvest/V2OrSSPositionHarvest.tsx` | Add `MerklRewardsDisplay` + `IncentraRewardsDisplay` |

### No Changes Needed
| File | Reason |
|------|--------|
| `hooks/useMerkl.tsx` | Existing hook is sufficient |
| `hooks/useIncentra.tsx` | Existing hook is sufficient |
| `components/Merkl/MerklSection.tsx` | Keep as-is for detail pages |
| `components/PositionModals/InfinitySS/` | No Harvest tab for InfinitySTABLE |

---

## 8. Testing Checklist

- [ ] V3 position with active Merkl rewards → shows Merkl section, Claim works
- [ ] V3 position with active Incentra campaign → shows Incentra section with external link
- [ ] V3 position with both Merkl + Incentra → shows both sections
- [ ] V3 position with neither → no extra UI
- [ ] V3 position out-of-range with Merkl → shows out-of-range warning
- [ ] V3 position with < $20 liquidity and Merkl → shows insufficient liquidity warning
- [ ] Infinity CL position with Merkl → Claim works with poolId (bytes32)
- [ ] Infinity Bin position with Merkl → Claim works
- [ ] V2/Stable position with Merkl → Claim works with lpAddress
- [ ] V2/Stable position with Incentra → shows external link
- [ ] Wrong network → claim/collect buttons hidden, Switch Network button shown
- [ ] Merkl claim success → toast notification, rewards refresh
- [ ] Incentra link → opens correct campaign page in new tab
- [ ] Modal sizing → no layout overflow with all sections visible
- [ ] InfinitySTABLE → no Harvest tab, no changes

---

## 9. Open Questions

1. ~~Should the `MerklSection` component be reused as-is, or should we build a purpose-fit Harvest tab variant?~~ **Resolved**: Option B — lightweight card design matching existing cards.

2. ~~Should Merkl claim be batched with farm harvest in the `HarvestPositionsModal`?~~ **Resolved**: Not touching HarvestPositionsModal.

3. **How to compute `outRange` and `notEnoughLiquidity` in each Harvest component?**
   - V3: `useDerivedPositionInfo` gives pool tick → compare with position tick range.
   - Infinity CL: similar tick comparison.
   - V2/Stable: no range concept, always `false`.
   - For `notEnoughLiquidity`, need fiat value of the position which may require additional hooks.
   - Currently these props are optional on `MerklRewardsDisplay` — can be wired up as a follow-up.

4. ~~Should Incentra section show APR or just a link?~~ **Resolved**: Shows APR when available ("earning X% APR from Incentra"), otherwise a generic message. Both include the external claim link.
