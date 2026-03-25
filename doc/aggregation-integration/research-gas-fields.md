# Research: Are `gasUseEstimateBase`, `gasUseEstimateQuote`, `inputAmountWithGasAdjusted`, `outputAmountWithGasAdjusted` needed in aggregator trades?

## Context

In `packages/aggregator-sdk/src/deserializeAggregatorResponse.ts`, the aggregator trade is constructed with these four fields hard-coded to zero/identity values:

```ts
gasUseEstimateBase: CurrencyAmount.fromRawAmount(inputToken, 0),
gasUseEstimateQuote: CurrencyAmount.fromRawAmount(outputToken, 0),
inputAmountWithGasAdjusted: inputAmount,       // same as inputAmount
outputAmountWithGasAdjusted: outputAmount,      // same as outputAmount
```

The question: are these fields actually consumed downstream, and does it matter that they're dummy values?

---

## Field definitions (semantic meaning in the native router)

| Field | Meaning |
|---|---|
| `gasUseEstimateBase` | Gas cost denominated in the **base currency** (input currency for EXACT_INPUT) |
| `gasUseEstimateQuote` | Gas cost denominated in the **quote currency** (output currency for EXACT_INPUT) |
| `inputAmountWithGasAdjusted` | `inputAmount` adjusted by subtracting gas cost (for EXACT_OUTPUT) |
| `outputAmountWithGasAdjusted` | `outputAmount` adjusted by subtracting gas cost (for EXACT_INPUT) |

These are computed by the native router (`packages/routing-sdk`, `packages/smart-router/evm/infinity-router`) during route scoring. They allow the router to compare routes on a gas-inclusive basis.

---

## Exhaustive consumer analysis

### 1. `routing-sdk/src/utils/getBetterTrade.ts` — **ACTIVELY USED (native router only)**

```ts
export function isTradeBetter<T extends Trade<TradeType>>(tradeA: T, tradeB: T): boolean {
  const isExactIn = tradeA.tradeType === TradeType.EXACT_INPUT
  if (isExactIn) {
    return tradeA.outputAmountWithGasAdjusted.greaterThan(tradeB.outputAmountWithGasAdjusted)
  }
  return tradeA.inputAmountWithGasAdjusted.lessThan(tradeB.inputAmountWithGasAdjusted)
}
```

**Verdict:** This is only called within `routing-sdk/src/findBestTrade.ts` to compare candidate routes *inside the router*. Aggregator trades never pass through `findBestTrade`. **Not relevant to aggregator.**

### 2. `smart-router/evm/infinity-router/utils/getBetterTrade.ts` — **ACTIVELY USED (native router only)**

```ts
if (tradeB!.outputAmountWithGasAdjusted.greaterThan(tradeA!.outputAmountWithGasAdjusted)) { ... }
if (tradeB!.inputAmountWithGasAdjusted.lessThan(tradeA!.inputAmountWithGasAdjusted)) { ... }
```

**Verdict:** Only called in `smart-router/evm/infinity-router/trade.ts` to pick between single-split vs multi-split results. Same conclusion: **not relevant to aggregator.**

### 3. `routing-sdk/src/stream.ts` — `getBestStreamsConfig` — **READS `gasUseEstimateBase` (native router only)**

```ts
const { gasUseEstimateBase, inputAmount, outputAmount } = trade
if (!gasUseEstimateBase) { return DEFAULT_STREAM }
const bestFlowAmount = Math.sqrt(
  (Number(gasUseEstimateBase.toExact()) * Number(amount.toExact())) / Number(formatFraction(priceImpact.asFraction)),
)
```

**Verdict:** Only called from `routing-sdk/src/findBestTrade.ts`. Aggregator trades never reach here. **Not relevant to aggregator.**

### 4. `smart-router/evm/infinity-router/trade.ts` — `getBestStreamsConfig` — **READS `gasUseEstimateBase` (native router only)**

Same logic as above, just the non-SDK copy. Only called internally during `getBestTrade`.

**Verdict:** **Not relevant to aggregator.**

### 5. `apps/web/src/hooks/useAutoSlippage.tsx` — **READS `gasUseEstimateBase` at runtime**

```ts
const isV4Trade = (trade) => 'gasUseEstimate' in trade && !('orderInfo' in trade)

// In calculateGasEstimateUSD:
if (isV4Trade(trade)) {
  const baseGasEstimate = trade.gasUseEstimateBase
  if (baseGasEstimate && baseGasEstimatePrice) {
    const baseAmount = parseFloat(baseGasEstimate.toSignificant(6))
    return baseAmount * parseFloat(baseGasEstimatePrice.toSignificant(6))
  }
  return null
}
```

And higher up:
```ts
const baseGasEstimateCurrency = isV4Trade(trade) ? trade?.gasUseEstimateBase?.currency : undefined
const baseGasEstimatePrice = useStablecoinPrice(baseGasEstimateCurrency, { enabled: Boolean(trade) })
```

**Verdict:** The aggregator trade *does* have `gasUseEstimate` and *doesn't* have `orderInfo`, so `isV4Trade` returns `true`. The code reads `gasUseEstimateBase`, which is `CurrencyAmount(inputToken, 0)`. This means:
- `baseGasEstimate.toSignificant(6)` → `"0"` → `baseAmount` = 0
- `calculateGasEstimateUSD` returns `0`
- In `dollarCostToUse`: `supportsGasEstimate && gasEstimateUSD` → `0` is falsy, so it **falls through to `gasCostUSDValue`** (the native gas heuristic)

**Result:** The zero value is harmless — auto-slippage falls back to the native gas price heuristic. But the `useStablecoinPrice` hook is called with `inputToken` as currency, triggering a **wasted price fetch**. Minor perf cost, no correctness issue.

### 6. `apps/web/src/quoter/utils/getVerifiedTrade.ts` — `reviseGasUseEstimate` — **READS ALL FOUR FIELDS**

```ts
function reviseGasUseEstimate(tradeType, estimate, actualGasUseEstimate) {
  const factor = new Fraction(actualGasUseEstimate, estimate.gasUseEstimate)
  const gasUseEstimateBase = factor.denominator > 0n
    ? estimate.gasUseEstimateBase.multiply(factor) : ...
  // ...similarly for gasUseEstimateQuote, inputAmountWithGasAdjusted, outputAmountWithGasAdjusted
}
```

**Verdict:** `getVerifiedTrade` is **never imported anywhere** in the codebase (verified with grep). It's dead code. **Not relevant.**

### 7. `apps/web/src/quoter/utils/getBetterQuote.ts` — **READS `inputAmountWithGasAdjusted` / `outputAmountWithGasAdjusted` conditionally**

```ts
const { factorGasCost = false } = options || {}
const outputAmountB = factorGasCost
  ? tradeB.outputAmountWithGasAdjusted ?? tradeB.outputAmount
  : tradeB.outputAmount
```

**Verdict:** `factorGasCost` is typed as `factorGasCost?: false` in `UseBetterQuoteOptions`, so it can only ever be `false` or `undefined`. The gas-adjusted fields are **never read at runtime**. The actual call in `findBestQuote.ts` passes no options:

```ts
isBetterQuoteTrade(bestOrder.trade, order.trade) // no options → factorGasCost = false
```

**Not relevant to aggregator.**

### 8. `routing-sdk/src/route.ts` — `mergeRoute` — **ADDS gas fields when merging**

Only called internally in routing-sdk during route construction. **Not relevant to aggregator.**

### 9. Serializers/transformers — **PASS-THROUGH only**

Files like `routing-sdk/src/utils/transformer.ts`, `smart-router/evm/infinity-router/transformer.ts` serialize/deserialize all four fields, but they're only exercised when transferring native router trades between workers. The aggregator trade uses its own deserialization. **Not relevant.**

---

## Summary table

| Consumer | File | Field(s) read | Reached by aggregator trade? | Impact |
|---|---|---|---|---|
| `isTradeBetter` | `routing-sdk/src/utils/getBetterTrade.ts` | `inputAmountWithGasAdjusted`, `outputAmountWithGasAdjusted` | No — internal to routing-sdk | None |
| `getBetterTrade` | `smart-router/.../getBetterTrade.ts` | `inputAmountWithGasAdjusted`, `outputAmountWithGasAdjusted` | No — internal to infinity-router | None |
| `getBestStreamsConfig` | `routing-sdk/src/stream.ts` | `gasUseEstimateBase` | No — internal to routing-sdk | None |
| `getBestStreamsConfig` | `smart-router/.../trade.ts` | `gasUseEstimateBase` | No — internal to infinity-router | None |
| **`useAutoSlippage`** | `apps/web/src/hooks/useAutoSlippage.tsx` | **`gasUseEstimateBase`** | **Yes** | Zero value → falls through to native heuristic. Triggers wasted `useStablecoinPrice` call. |
| `reviseGasUseEstimate` | `apps/web/.../getVerifiedTrade.ts` | All four | No — dead code (never imported) | None |
| `isBetterQuoteTrade` | `apps/web/.../getBetterQuote.ts` | `inputAmountWithGasAdjusted`, `outputAmountWithGasAdjusted` | TypeScript-reachable but `factorGasCost` is always `false` | None |
| `mergeRoute` | `routing-sdk/src/route.ts` | All four | No — internal to routing-sdk | None |
| Serializers | Various transformer files | All four | No — separate serialization path | None |

---

## Conclusion

**No. The aggregator trade does not truly need these fields.** They exist solely to satisfy the `GasUseEstimate` type shape shared with the native router. The only runtime consumer that touches an aggregator trade's gas fields is `useAutoSlippage`, and the zero value correctly degrades to the native gas heuristic.

### Recommendation

| Action | Rationale |
|---|---|
| **Keep zero-valued fields for now** | Required by the shared `GasUseEstimate` type. Removing them requires either making them optional in the type or creating a separate type for aggregator trades. |
| **Consider making the aggregator trade skip the V4 branch in `useAutoSlippage`** | Avoids the wasted `useStablecoinPrice` call. Could be done by adding an `isAggregatorTrade` type guard, or by making the aggregator trade return `gasUseEstimateBase: undefined` (requires making the field optional in the type). |
| **If the aggregator API eventually provides gas estimates**, populate them properly instead of zeroing them out — `useAutoSlippage` would then give better auto-slippage for aggregator trades. |
| **`getVerifiedTrade.ts` can be deleted** | It's dead code — never imported. |
| **`factorGasCost` in `UseBetterQuoteOptions` is vestigial** | It's typed as `false`-only. The gas-adjusted comparison path is unreachable. Could be cleaned up independently. |
