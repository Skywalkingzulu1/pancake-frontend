# Global position cross-chain refactor plan

## Goal

Keep **`useDerivedBurnInfo`** (V2) and **`useStableDerivedBurnInfo`** (Stable) **unchanged** from their “classic” remove-liquidity page behavior: **no optional chain snapshot**, no `targetChainId` branching inside the hook.

Cross-chain / position-modal-only behavior moves to **new hooks** that **fork** the established implementations and add **chain override** (snapshot + `targetChainId`) in one place.

This preserves a stable API for **`views/RemoveLiquidity`** while **`PositionModals`** use the extended hooks.

---

## Current state (baseline)

| Hook | Location | Options today |
|------|----------|----------------|
| `useDerivedBurnInfo` | `apps/web/src/state/burn/hooks.ts` | Optional `UseDerivedBurnInfoOptions` (`targetChainId`, `chainSnapshot`) |
| `useStableDerivedBurnInfo` | `apps/web/src/views/RemoveLiquidity/RemoveStableLiquidity/hooks/useStableDerivedBurnInfo.ts` | Optional `UseStableDerivedBurnInfoOptions` |

**Consumers without options (must keep working, same behavior):**

- `views/RemoveLiquidity/index.tsx` → `useDerivedBurnInfo(currencyA, currencyB)`
- `views/RemoveLiquidity/RemoveStableLiquidity/index.tsx` → `useStableDerivedBurnInfo(currencyA, currencyB)`

**Consumers with options (position modal only today):**

- `V2OrSS/Remove/V2PositionRemove.tsx` → `useDerivedBurnInfo(..., derivedBurnOptions)`
- `V2OrSS/Remove/SSPositionRemove.tsx` → `useStableDerivedBurnInfo(..., stableDerivedBurnOptions)`

---

## Target architecture

### 1. Restore “classic” global hooks (no cross-chain in core)

- **`state/burn/hooks.ts`**
  - Remove `DerivedBurnChainSnapshot`, `UseDerivedBurnInfoOptions`, and all `useSnapshot` / `options?.chainSnapshot` logic.
  - Export **`useDerivedBurnInfo(currencyA, currencyB)`** with the **same** return type and semantics as today when **no** options are passed (matches Remove Liquidity page).

- **`useStableDerivedBurnInfo.ts`**
  - Remove `StableDerivedBurnChainSnapshot`, `UseStableDerivedBurnInfoOptions`, and snapshot / cross-chain read branches.
  - Export **`useStableDerivedBurnInfo(currencyA, currencyB)`** only — same as current behavior when options are omitted.

**Note:** This is a **behavioral no-op** for `RemoveLiquidity` routes that never passed options.

### 2. Add new hooks (fork + chain override)

Create **two** new modules owned by the position-modal / cross-chain feature (suggested location):

`state/burn/` (V2) and `views/RemoveLiquidity/RemoveStableLiquidity/hooks/` (Stable)

| New hook | Suggested file | Responsibility |
|----------|----------------|----------------|
| `useDerivedBurnInfoByChain` | `useDerivedBurnInfoByChain.ts` | Copy of current **full** `useDerivedBurnInfo` implementation **including** `targetChainId` + `chainSnapshot` behavior. |
| `useStableDerivedBurnInfoByChain` | `useStableDerivedBurnInfoByChain.ts` | Copy of current **full** `useStableDerivedBurnInfo` including stable snapshot + cross-chain `calc_coins_amount` reads. |

**API sketch**

```ts
// V2
useDerivedBurnInfoByChain(
  currencyA,
  currencyB,
  options: { targetChainId: number; chainSnapshot: DerivedBurnChainSnapshot } | undefined,
)

// Stable
useStableDerivedBurnInfoByChain(
  currencyA,
  currencyB,
  options: { targetChainId: number; chainSnapshot: StableDerivedBurnChainSnapshot } | undefined,
)
```

- Move **exported types** (`DerivedBurnChainSnapshot`, etc.) to the new files **or** to a small `types.ts` next to these hooks — **not** left on the trimmed global hooks.

### 3. Wire position modals only

- **`V2PositionRemove.tsx`**: import **`useDerivedBurnInfoByChain`** instead of **`useDerivedBurnInfo`**; pass `derivedBurnOptions` as today.
- **`SSPositionRemove.tsx`**: import **`useStableDerivedBurnInfoByChain`** instead of **`useStableDerivedBurnInfo`**; pass `stableDerivedBurnOptions` as today.

No changes to **`views/RemoveLiquidity`** imports.

---

## Implementation order (recommended)

1. **Add** `useDerivedBurnInfoByChain.ts` by **copying** the current body of `useDerivedBurnInfo` from `state/burn/hooks.ts` (including options + snapshot logic). Adjust imports to pull `Field`, reducer, wallet hooks, etc. Re-export or colocate types.
2. **Switch** `V2PositionRemove` to the new hook and **verify** modal + cross-chain preview.
3. **Strip** options/snapshot code from **`state/burn/hooks.ts`** `useDerivedBurnInfo` and run **Remove Liquidity** regression (manual or E2E).
4. Repeat **1–3** for Stable: **`useStableDerivedBurnInfoByChain`**, **`SSPositionRemove`**, then strip **`useStableDerivedBurnInfo`**.
5. **Update** `GLOBAL_HOOKS_CROSS_CHAIN_REMOVE.md` (or replace with a pointer to this file) so docs describe **new hook locations**, not “extended global hook.”
6. **Lint / typecheck** whole `apps/web`.

---

## Duplication & drift (explicit tradeoff)

- **Pros:** Zero risk to Remove Liquidity; clear boundary; global hooks stay minimal.
- **Cons:** Two copies of similar logic. **Mitigations:**
  - Keep copies **side-by-side** in git history when fixing bugs; consider **one-way** sync: bugfixes in classic hook → port to ByChain if applicable.
  - Optionally later extract **pure helpers** (e.g. `percentToRemoveFromIndependentField`) **without** changing `useDerivedBurnInfo` signature — only if duplication becomes painful.

---

## Out of scope (unless requested later)

- Refactoring **`V2PositionRemove`** modal-local “exceed LP” duplication (still separate concern).
- Changing **`getV2StablePositionCurrencyOverrides`** (native + farming display vs wallet-only burn).

---

## Verification checklist

- [ ] Remove Liquidity **V2** page: amounts, errors, approval flow unchanged.
- [ ] Remove Liquidity **Stable** page: same.
- [ ] Position modal **V2** remove: snapshot when `chainId !== positionChainId` still correct.
- [ ] Position modal **SS** remove: same for stable snapshot.
- [ ] No remaining imports of `UseDerivedBurnInfoOptions` / snapshot types from `state/burn/hooks.ts` except if re-exported temporarily (prefer none).

---

## Summary

| Piece | After refactor |
|-------|----------------|
| `useDerivedBurnInfo` | Classic only; no chain override. |
| `useDerivedBurnInfoByChain` | Position modal + any future cross-chain V2 remove UI. |
| `useStableDerivedBurnInfo` | Classic only. |
| `useStableDerivedBurnInfoByChain` | Position modal + future stable cross-chain UI. |

This matches the idea: **do not edit established global hooks for the new behavior** — **fork** into **`…ByChain`** and keep the originals **tried-and-tested** for existing routes.

---

## Status

**Implemented** in `apps/web`:

- `state/burn/useDerivedBurnInfoByChain.ts`
- `views/RemoveLiquidity/RemoveStableLiquidity/hooks/useStableDerivedBurnInfoByChain.ts`
- `state/burn/hooks.ts` — `useDerivedBurnInfo` (no options)
- `views/RemoveLiquidity/RemoveStableLiquidity/hooks/useStableDerivedBurnInfo.ts` — `useStableDerivedBurnInfo` (no options)
- `V2PositionRemove` / `SSPositionRemove` import the ByChain hooks
