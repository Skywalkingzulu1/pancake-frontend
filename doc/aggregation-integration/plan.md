# Simplify Aggregator — Drop Worker, Keep Atom Pattern

## Motivation

The current `bestAggregatorTradeAtom` is a 239-line Jotai atom that:

1. Fetches candidate pools from the Edge API (`fetchCandidatePoolsLite`)
2. Calls the aggregator API for pool hints
3. Filters candidate pools by aggregator response (buggy — see [investigate-insufficient-liquidity.md](investigate-insufficient-liquidity.md))
4. Runs the SmartRouter worker (`worker.getBestTrade`) with restricted pools
5. Parses the worker result into `InterfaceOrder`

The aggregator backend already computes the optimal route. The frontend should just call the API and map the response — no pool fetching, no worker, no filtering. The atom stays as a Jotai `atomFamily` (`bestAggregatorQuoteAtom`) for compatibility with the existing `routingStrategy` / `bestSameChainAtom` pipeline.

## Architecture: Current vs Proposed

**Current flow:**

```
useQuoterSync
  → bestCrossChainQuoteAtom
    → bestSameChainAtom
      → routingStrategyAtom (light, full, x)
        → bestAggregatorTradeAtom
          → Edge API (pool candidates)        ← REMOVE
          → Aggregator API (pool hints)       ← KEEP (becomes sole source)
          → SmartRouter Worker (on-chain)     ← REMOVE
        → bestXApiAtom
```

**Proposed flow (aggregator races PCSX, old bestSameChainAtom as fallback):**

```
useQuoterSync
  → bestCrossChainQuoteAtom                    ← MODIFIED (same-chain path)
    → [same-chain] race(bestAggregatorQuoteAtom, bestXApiAtom)
      → bestAggregatorQuoteAtom                ← NEW
        → @pancakeswap/aggregator-sdk
          → AggregatorService.getQuote()
          → deserializeAggregatorResponse → InterfaceOrder
      → bestXApiAtom (unchanged)
      → pick best via findBestQuote
      → if aggregator fails → fallback to bestSameChainAtom (old behavior, unchanged)
        → routingStrategyAtom (unchanged — still points to bestAggregatorTradeAtom + bestXApiAtom)
        → compare bestSameChainAtom result with X (if X succeeded)
    → [cross-chain] unchanged
```

**Key design decisions:**

- Aggregator and PCSX (X API) **race in parallel** at the `bestCrossChainQuoteAtom` level
- If aggregator succeeds + X succeeds → pick best of aggregator vs X (no `bestSameChainAtom`)
- If aggregator succeeds + X fails → pick aggregator
- If aggregator fails + X succeeds → call `bestSameChainAtom`, compare its result with X, pick best
- If aggregator fails + X fails → call `bestSameChainAtom` only (full fallback)
- **Fallback trigger:** `bestSameChainAtom` is called whenever the aggregator fails, regardless of X result

**What stays the same:**

- `useQuoterSync` — unchanged
- `bestXApiAtom` — unchanged (raced at `bestCrossChainQuoteAtom` level)
- `bestSameChainAtom` — unchanged (kept as fallback, still uses `routingStrategyAtom`)
- `routingStrategyAtom` / `routingStrategy.ts` — **unchanged** (still points to `bestAggregatorTradeAtom` + X, only used as fallback)
- `bestAggregatorTradeAtom` — **kept unchanged** (worker-based, used by `routingStrategyAtom` in fallback path)
- `baseAllTypeBestTradeAtom` / `bestTradeUISyncAtom` / `useAllTypeBestTrade` — unchanged
- All swap UI components — unchanged

**What changes:**

- `bestCrossChainQuoteAtom` — same-chain path: race aggregator + X, fallback to `bestSameChainAtom` on failure

---

## Step 1: Aggregator API Response Contract

The current response is missing data the UI needs. The backend must be enhanced.

**Current response (insufficient):**

```json
{
  "trades": [
    {
      "trade_type": "ExactInput",
      "input_amount": "10000000000000000000",
      "output_amount": "5958051444159719243823",
      "gas_use_estimate": 435000,
      "routes": [
        {
          "percent": 100.0,
          "input_amount": "10000000000000000000",
          "output_amount": "5958051444159719243823",
          "gas_use_estimate": 435000,
          "path": ["0xbb4CdB...", "0x8AC76a...", "0x55d398..."],
          "pools": ["0xd99c7F...", "0x3EFebC..."]
        }
      ]
    }
  ]
}
```

**Required response (add token metadata, pool types, price impact):**

```json
{
  "trades": [
    {
      "trade_type": "exact_input",
      "input_amount": "10000000000000000000",
      "output_amount": "5958051444159719243823",
      "gas_use_estimate": "435000",
      "gas_use_estimate_usd": "120000000000000000",
      "price_impact_bps": 5,
      "routes": [
        {
          "percent": 100,
          "input_amount": "10000000000000000000",
          "output_amount": "5958051444159719243823",
          "path": [
            { "address": "0xbb4CdB...", "decimals": 18, "symbol": "WBNB" },
            { "address": "0x8AC76a...", "decimals": 18, "symbol": "USDC" },
            { "address": "0x55d398...", "decimals": 18, "symbol": "USDT" }
          ],
          "pools": [
            { "address": "0xd99c7F...", "type": "v3", "fee": 500 },
            { "address": "0x3EFebC...", "type": "stable", "fee": 100 }
          ]
        }
      ]
    }
  ]
}
```

**New fields required from backend:**

| Field                              | Why needed                                                                                                                                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `path[].decimals`, `path[].symbol` | Construct `Token` / `CurrencyAmount` objects for display                                                                                                                                               |
| `pools[].type`                     | Must match `Protocol` enum values: `"v2"` / `"v3"` / `"stable"` / `"infinityBin"` / `"infinityCl"` / `"infinityStable"` — pool type icons in `RoutesBreakdown`, `isStablePool` check in `TradeDetails` |
| `pools[].fee`                      | Fee tier display                                                                                                                                                                                       |
| `gas_use_estimate` (as string)     | BigInt safety                                                                                                                                                                                          |
| `gas_use_estimate_usd`             | Gas-adjusted amount comparison                                                                                                                                                                         |
| `price_impact_bps`                 | Price impact warning — backend computes this instead of frontend needing mid-price from pool state                                                                                                     |

---

## Step 2a: Create `@pancakeswap/aggregator-sdk` package

**New package:** `packages/aggregator-sdk/`

Encapsulates all aggregator API integration — types, fetch logic, response mapping — into a standalone SDK package. The atom in `apps/web` just imports and calls `AggregatorService.getQuote(...)`.

**Package structure:**

```
packages/aggregator-sdk/
  package.json
  src/
    index.ts                    — public exports
    AggregatorService.ts        — service class (fetch + map)
    types.ts                    — API request/response types
    deserializeAggregatorResponse.ts — deserialize API JSON → InterfaceOrder
```

`**AggregatorService` class:\*\*

```typescript
import { TradeType, CurrencyAmount, Currency } from '@pancakeswap/swap-sdk-core'
import { deserializeAggregatorResponse } from './deserializeAggregatorResponse'
import type { AggregatorQuoteResponse, AggregatorQuoteParams } from './types'

export class AggregatorService {
  constructor(private readonly baseUrl: string) {}

  async getQuote(params: AggregatorQuoteParams, signal?: AbortSignal): Promise<InterfaceOrder | undefined> {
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
```

`**types.ts`:\*\*

```typescript
import { TradeType } from '@pancakeswap/swap-sdk-core'
import { Protocol } from '@pancakeswap/farms'

export interface AggregatorQuoteParams {
  chainId: number
  tokenIn: string
  tokenOut: string
  amount: string
  tradeType: TradeType
  wrappedNative: string
  gasPriceWei?: string
}

export interface AggregatorTokenInfo {
  address: string
  decimals: number
  symbol: string
}

export interface AggregatorPoolInfo {
  address: string
  type: Protocol // uses Protocol enum from @pancakeswap/farms
  fee?: number
}

export interface AggregatorRoute {
  percent: number
  input_amount: string
  output_amount: string
  path: AggregatorTokenInfo[]
  pools: AggregatorPoolInfo[]
}

export interface AggregatorTradeRow {
  trade_type: string
  input_amount: string
  output_amount: string
  gas_use_estimate: string
  gas_use_estimate_usd?: string
  price_impact_bps?: number
  routes: AggregatorRoute[]
}

export interface AggregatorQuoteResponse {
  error?: string
  trades?: AggregatorTradeRow[]
}
```

---

## Step 2b: Create `bestAggregatorQuoteAtom`

**New file:** `apps/web/src/quoter/atom/bestAggregatorQuoteAtom.ts`

Replaces `bestAggregatorTradeAtom`. Same `atomFamily` + `atomWithLoadable` pattern, but the internals are drastically simpler: delegates to `AggregatorService.getQuote()` from the SDK. No pool fetching, no worker.

Uses existing `safeGetAddress` from `utils/safeGetAddress` (already in codebase) instead of a custom `tokenAddressForAggregator` function.

```typescript
import { TradeType } from '@pancakeswap/swap-sdk-core'
import { WNATIVE } from '@pancakeswap/sdk'
import { AggregatorService } from '@pancakeswap/aggregator-sdk'
import { withTimeout } from '@pancakeswap/utils/withTimeout'
import { GELATO_NATIVE } from 'config/constants'
import { AGGREGATOR_API_BASE_URL } from 'config/constants/endpoints'
import { atomFamily } from 'jotai/utils'
import { QUOTE_TIMEOUT } from 'quoter/consts'
import { quoteTraceAtom } from 'quoter/perf/quoteTracker'
import { QuoteQuery } from 'quoter/quoter.types'
import { gasPriceWeiAtom } from 'quoter/utils/gasPriceAtom'
import { InterfaceOrder } from 'views/Swap/utils'
import { zeroAddress } from 'viem'
import { safeGetAddress, isAddressEqual } from 'utils/safeGetAddress'
import { atomWithLoadable } from './atomWithLoadable'

const aggregatorService = new AggregatorService(AGGREGATOR_API_BASE_URL ?? '')

function getWrappedTokenAddress(addr: string | undefined): string | undefined {
  const checksummed = safeGetAddress(addr)
  if (!checksummed) return undefined
  if (isAddressEqual(checksummed, zeroAddress) || isAddressEqual(checksummed, GELATO_NATIVE)) {
    return undefined
  }
  return checksummed
}

function isEqualAggregatorQuoteQuery(a: QuoteQuery, b: QuoteQuery) {
  return a.hash === b.hash
}

export const bestAggregatorQuoteAtom = atomFamily((option: QuoteQuery) => {
  const { amount, currency, tradeType } = option
  return atomWithLoadable(async (get) => {
    if (!amount || !amount.currency || !currency) {
      return undefined
    }

    const controller = new AbortController()
    const perf = get(quoteTraceAtom(option))
    perf.tracker.track('start')
    const { chainId } = currency

    const query = withTimeout(
      async () => {
        const tt = tradeType || TradeType.EXACT_INPUT
        const inputCur = tt === TradeType.EXACT_INPUT ? amount.currency : currency
        const outputCur = tt === TradeType.EXACT_INPUT ? currency : amount.currency

        const tokenIn = getWrappedTokenAddress(inputCur.wrapped.address)
        const tokenOut = getWrappedTokenAddress(outputCur.wrapped.address)
        if (!tokenIn || !tokenOut) {
          throw new Error('Invalid token pair for aggregator')
        }

        const wnative = WNATIVE[chainId as keyof typeof WNATIVE]
        if (!wnative) {
          throw new Error(`No WNATIVE for chain ${chainId}`)
        }

        const gasPriceWei = await get(gasPriceWeiAtom(currency?.chainId))
        const gasPriceStr =
          typeof gasPriceWei !== 'function' && gasPriceWei !== undefined ? gasPriceWei.toString() : '0'

        const order = await aggregatorService.getQuote(
          {
            chainId,
            tokenIn,
            tokenOut,
            amount: amount.quotient.toString(),
            tradeType: tt,
            wrappedNative: wnative.address,
            gasPriceWei: gasPriceStr,
          },
          controller.signal,
        )

        if (!order) {
          throw new Error('No valid trade from aggregator')
        }

        order.trade.quoteQueryHash = option.hash
        perf.tracker.success(order)
        return order
      },
      {
        ms: QUOTE_TIMEOUT[chainId as keyof typeof QUOTE_TIMEOUT] ?? 12_000,
        abort: () => {
          controller?.abort()
        },
      },
    )

    try {
      return await query()
    } catch (ex) {
      perf.tracker.fail(ex)
      controller?.abort()
      throw ex
    } finally {
      perf.tracker.report()
    }
  })
}, isEqualAggregatorQuoteQuery)
```

**Key differences from old `bestAggregatorTradeAtom`:**

| Old (239 lines)                                            | New (~90 lines)                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------ |
| `fetchCandidatePoolsLite` → Edge API                       | Removed                                                      |
| `filterPools`                                              | Removed                                                      |
| Aggregator API call inlined (URL construction, fetch)      | Delegated to `AggregatorService.getQuote()` from SDK         |
| `filterCandidatePoolsByAggregator` (buggy)                 | Removed                                                      |
| `worker.getBestTrade` → on-chain quote                     | Removed                                                      |
| `SmartRouter.Transformer.parseTrade`                       | Removed — SDK deserializer builds `InterfaceOrder` directly  |
| `isEqualAggregatorQuoteQuery` (hash + maxHops + maxSplits) | Simplified to hash-only (no light/full split)                |
| `quoteProvider` created but barely used                    | Removed                                                      |
| Custom `tokenAddressForAggregator`                         | Reuses existing `safeGetAddress` from `utils/safeGetAddress` |

**What stays the same:**

- `atomFamily` + `atomWithLoadable` pattern — identical to other atoms
- `withTimeout` + `AbortController` — same timeout/abort behavior
- `quoteTraceAtom` perf tracking — same start/success/fail/report lifecycle
- `gasPriceWeiAtom` — same gas price source
- Returns `InterfaceOrder` — compatible with `routingStrategyAtom` / `bestSameChainAtom`

---

## Step 3: Response Deserializer (inside SDK)

**File:** `packages/aggregator-sdk/src/deserializeAggregatorResponse.ts`

Lives inside the SDK package (Step 2a). Deserializes the aggregator JSON response into an `InterfaceOrder` (a `ClassicOrder` with `OrderType.PCS_CLASSIC`).

The UI reads these fields from the trade (traced from `apps/web/src/views/SwapSimplify/InfinitySwap/index.tsx` and `TradeDetails.tsx`):

- `trade.inputAmount` / `trade.outputAmount` — `CurrencyAmount<Currency>` — for FormMain amounts
- `trade.tradeType` — `TradeType` — for exact-in vs exact-out display
- `trade.routes` — `RouteDisplayEssentials[]` — for `RoutesBreakdown` (needs `path: Currency[]`, `pools`, `percent`, `type`)
- `SmartRouter.getExecutionPrice(trade)` — derives from `inputAmount` / `outputAmount` — for `PricingAndSlippage`
- `computeTradePriceBreakdown(trade)` — for price impact — **replaced by `price_impact_bps` from API**

```typescript
import { OrderType } from '@pancakeswap/price-api-sdk'
import { Protocol } from '@pancakeswap/farms'
import { PoolType } from '@pancakeswap/smart-router'
import { CurrencyAmount, Token, TradeType } from '@pancakeswap/swap-sdk-core'
import type { InterfaceOrder } from 'views/Swap/utils'
import type { AggregatorQuoteResponse, AggregatorPoolInfo } from './types'

const PROTOCOL_TO_POOL_TYPE: Record<Protocol, PoolType> = {
  [Protocol.V2]: PoolType.V2,
  [Protocol.V3]: PoolType.V3,
  [Protocol.STABLE]: PoolType.STABLE,
  [Protocol.InfinityCLAMM]: PoolType.InfinityCL,
  [Protocol.InfinityBIN]: PoolType.InfinityBIN,
  [Protocol.InfinitySTABLE]: PoolType.InfinityStable,
}

export function deserializeAggregatorResponse(
  json: AggregatorQuoteResponse,
  chainId: number,
  tradeType: TradeType,
): InterfaceOrder | undefined {
  if (json.error || !json.trades?.length) return undefined

  const best = json.trades[0]
  if (!best?.routes?.length) return undefined

  const firstPath = best.routes[0].path
  const inputToken = new Token(chainId, firstPath[0].address, firstPath[0].decimals, firstPath[0].symbol)
  const lastIdx = firstPath.length - 1
  const outputToken = new Token(
    chainId,
    firstPath[lastIdx].address,
    firstPath[lastIdx].decimals,
    firstPath[lastIdx].symbol,
  )

  const inputAmount = CurrencyAmount.fromRawAmount(inputToken, best.input_amount)
  const outputAmount = CurrencyAmount.fromRawAmount(outputToken, best.output_amount)

  const routes = best.routes.map((route) => {
    const routeTokens = route.path.map((t) => new Token(chainId, t.address, t.decimals, t.symbol))
    return {
      path: routeTokens,
      pools: route.pools.map((p) => ({
        address: p.address,
        type: PROTOCOL_TO_POOL_TYPE[p.type] ?? PoolType.V3,
        fee: p.fee,
        token0: routeTokens[0],
        token1: routeTokens[routeTokens.length - 1],
      })),
      inputAmount: CurrencyAmount.fromRawAmount(routeTokens[0], route.input_amount),
      outputAmount: CurrencyAmount.fromRawAmount(routeTokens[routeTokens.length - 1], route.output_amount),
      percent: route.percent,
      type: inferRouteType(route.pools),
    }
  })

  const trade = {
    tradeType,
    inputAmount,
    outputAmount,
    routes,
    gasUseEstimate: BigInt(best.gas_use_estimate ?? '0'),
    priceImpactBps: best.price_impact_bps,
  }

  return {
    type: OrderType.PCS_CLASSIC,
    trade,
  } as InterfaceOrder
}

function inferRouteType(pools: AggregatorPoolInfo[]): string {
  if (pools.length === 1) return pools[0].type
  const types = new Set(pools.map((p) => p.type))
  return types.size === 1 ? pools[0].type : 'mixed'
}
```

---

## Step 4: Modify `bestCrossChainQuoteAtom` — Race Aggregator + PCSX

**File to modify:** `apps/web/src/quoter/atom/bestCrossChainAtom.ts`

The same-chain path (line 87-88) currently delegates directly to `bestSameChainAtom`. Change it to race the aggregator and PCSX in parallel, pick the best, and fall back to `bestSameChainAtom` (old behavior) whenever the aggregator fails.

**Current code:**

```typescript
} else {
  return get(bestSameChainAtom(_option))
}
```

**Proposed change:**

```typescript
import { bestAggregatorQuoteAtom } from './bestAggregatorQuoteAtom'
import { bestXApiAtom } from './bestXAPIAtom'
import { bestSameChainAtom } from './bestSameChainAtom'
import { findBestQuote } from '../utils/findBestQuote'

// ... inside bestCrossChainQuoteAtom ...
} else {
  // Race aggregator + PCSX in parallel
  const aggregatorResult = get(bestAggregatorQuoteAtom(_option))
  const xResult = get(bestXApiAtom({ ..._option, routeKey: 'x' }))

  const aggregatorFailed = aggregatorResult.isFail()
  const xFailed = xResult.isFail()
  const anyPending = aggregatorResult.isPending() || xResult.isPending()

  // Aggregator failed → trigger bestSameChainAtom fallback
  if (aggregatorFailed) {
    const fallbackResult = get(bestSameChainAtom(_option))

    if (xFailed) {
      // Both aggregator + X failed → return bestSameChainAtom result directly
      return fallbackResult
    }

    // X succeeded, aggregator failed → compare X with bestSameChainAtom result
    const candidates = [xResult, fallbackResult]
    const best = findBestQuote(...candidates)
    if (best) {
      const [bestOrder] = best
      const fallbackPending = fallbackResult.isPending()
      if (fallbackPending) {
        return Loadable.Pending<InterfaceOrder>(bestOrder)
          .setExtra('placeholderHash', _option.placeholderHash!)
      }
      return Loadable.Just<InterfaceOrder>(bestOrder)
        .setExtra('placeholderHash', _option.placeholderHash!)
    }

    return fallbackResult
  }

  // Aggregator succeeded — compare with X (no bestSameChainAtom needed)
  const results = [aggregatorResult, xResult]
  const best = findBestQuote(...results)

  if (best) {
    const [bestOrder] = best
    if (anyPending) {
      return Loadable.Pending<InterfaceOrder>(bestOrder)
        .setExtra('placeholderHash', _option.placeholderHash!)
    }
    return Loadable.Just<InterfaceOrder>(bestOrder)
      .setExtra('placeholderHash', _option.placeholderHash!)
  }

  if (anyPending) {
    const placeHolder = get(placeholderAtom(_option.placeholderHash || ''))
    if (placeHolder) {
      return handlePlaceholderForPendingResult<InterfaceOrder>({
        result: Loadable.Pending<InterfaceOrder>(),
        placeholder: placeHolder,
        placeholderHash: _option.placeholderHash,
      })
    }
    return Loadable.Pending<InterfaceOrder>()
  }

  return Loadable.Nothing<InterfaceOrder>()
}
```

**How it works with Jotai reactivity:**

1. Both `bestAggregatorQuoteAtom` and `bestXApiAtom` start in parallel (Jotai resolves all `get()` dependencies concurrently)
2. As each resolves, the atom re-evaluates
3. **Aggregator succeeds** → compare aggregator vs X, pick best (no `bestSameChainAtom` call)
4. **Aggregator fails + X succeeds** → call `bestSameChainAtom`, compare its result with X, pick best
5. **Aggregator fails + X fails** → call `bestSameChainAtom` only (full fallback to old worker-based behavior)

**Note:** `findBestQuote` is currently a local function in `bestSameChainAtom.ts`. It should be extracted to a shared util (e.g. `quoter/utils/findBestQuote.ts`) so `bestCrossChainQuoteAtom` can import it.

---

## Step 5: No Changes to `routingStrategy.ts` or `bestSameChainAtom`

`routingStrategy.ts` and `bestSameChainAtom` stay **completely unchanged**. They are used as a fallback path whenever the aggregator fails in the primary racing (Step 4) — regardless of whether X succeeded or failed. The existing code already handles all fallback cases correctly:

- `routingStrategy.ts` — still points to `bestAggregatorTradeAtom` (worker-based) + `bestXApiAtom`
- `bestSameChainAtom` — still races strategies via `executeRoutes` / `findBestQuote`
- CMS token-specific routing overrides — still work
- `RWA_ONLY_ROUTING_CONFIG` — still works (X-only for RWA tokens)
- SVM (Solana) order routing — still works via `bestSVMOrderAtom`

**No files to modify in this step.**

---

## Step 6: No Changes to `useQuoterSync` or UI

The downstream pipeline stays untouched:

- `useQuoterSync` — **no changes** (still subscribes to `bestCrossChainQuoteAtom`)
- `baseAllTypeBestTradeAtom` / `bestTradeUISyncAtom` / `useAllTypeBestTrade` — **no changes**
- All swap UI components — **no changes**

---

## Step 7: Files to Create / Modify / Delete

### Create

| File / Package                                        | Purpose                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------- |
| `packages/aggregator-sdk/`                            | SDK package: `AggregatorService`, types, response deserializer  |
| `apps/web/src/quoter/atom/bestAggregatorQuoteAtom.ts` | New simplified atom (imports SDK)                               |
| `apps/web/src/quoter/utils/findBestQuote.ts`          | Extract `findBestQuote` from `bestSameChainAtom` to shared util |

### Modify

| File                                                 | Change                                                                            |
| ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| `apps/web/src/quoter/atom/bestCrossChainAtom.ts`     | Same-chain path: race aggregator + PCSX, fallback to `bestSameChainAtom` (Step 4) |
| `apps/web/src/quoter/hook/useSingleTokenSwapInfo.ts` | Switch import from `bestAggregatorTradeAtom` to `bestAggregatorQuoteAtom`         |

### Delete (no longer needed)

| File                                                            | Reason             |
| --------------------------------------------------------------- | ------------------ |
| `apps/web/src/quoter/atom/bestAMMTradeFromQuoterWorkerAtom.ts`  | Was already unused |
| `apps/web/src/quoter/atom/bestAMMTradeFromQuoterWorker2Atom.ts` | Was already unused |
| `apps/web/src/quoter/atom/bestRoutingSDKTradeAtom.ts`           | Was already unused |

### Keep unchanged (no modifications needed)

| File                                                  | Reason                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------ |
| `apps/web/src/quoter/hook/useQuoterSync.ts`           | Pipeline unchanged                                                       |
| `apps/web/src/quoter/atom/bestXAPIAtom.ts`            | Unchanged — now raced at `bestCrossChainQuoteAtom` level                 |
| `apps/web/src/quoter/atom/bestAggregatorTradeAtom.ts` | **Kept unchanged** — used by `routingStrategyAtom` in fallback path      |
| `apps/web/src/quoter/atom/routingStrategy.ts`         | **Kept unchanged** — only used as fallback when aggregator + X both fail |
| `apps/web/src/quoter/atom/bestSameChainAtom.ts`       | **Kept unchanged** — fallback path, still uses `routingStrategyAtom`     |
| `apps/web/src/quoter/atom/bestTradeUISyncAtom.ts`     | UI sync layer stays                                                      |
| `apps/web/src/quoter/hook/useAllTypeBestTrade.ts`     | UI hook stays                                                            |
| `apps/web/src/config/constants/endpoints.ts`          | `AGGREGATOR_QUOTE_API` already defined                                   |
| All swap UI components                                | No changes needed                                                        |

---

## Backend Requirements Checklist

Before frontend implementation, the aggregator API must support:

- `path` entries include `decimals` and `symbol` (not just address)
- `pools` entries include `type` matching `Protocol` enum (`"v2"` / `"v3"` / `"stable"` / `"infinityBin"` / `"infinityCl"` / `"infinityStable"`) and `fee`
- `gas_use_estimate` as string (not number) for BigInt safety
- `gas_use_estimate_usd` — gas cost denominated in a stable reference
- `price_impact_bps` — backend-computed price impact in basis points
- Correct handling of native token (accept wrapped address, return wrapped in path)

---

## Unit Tests

### Test files to create

| Test file | Tests for | Framework |
|---|---|---|
| `packages/aggregator-sdk/src/deserializeAggregatorResponse.test.ts` | Response deserializer (Step 3) | Vitest (package-level config) |
| `packages/aggregator-sdk/src/AggregatorService.test.ts` | Service fetch + error handling (Step 2a) | Vitest (package-level config) |
| `apps/web/src/quoter/utils/__test__/findBestQuote.test.ts` | Extracted best-quote comparator (Step 4) | Vitest (globals: true) |

### Test cases

#### 1. `deserializeAggregatorResponse.test.ts`

```typescript
import { describe, expect, it } from 'vitest'
import { TradeType } from '@pancakeswap/swap-sdk-core'
import { OrderType } from '@pancakeswap/price-api-sdk'
import { deserializeAggregatorResponse } from './deserializeAggregatorResponse'

describe('deserializeAggregatorResponse', () => {
  // --- Happy path ---
  it('should deserialize a single-route exact-input response into InterfaceOrder', () => {})
  it('should deserialize a multi-route (split) response', () => {})
  it('should deserialize an exact-output response', () => {})
  it('should set OrderType to PCS_CLASSIC', () => {})
  it('should construct correct Token objects with chainId, address, decimals, symbol', () => {})
  it('should compute inputAmount and outputAmount as CurrencyAmount from raw strings', () => {})
  it('should map pool types using PROTOCOL_TO_POOL_TYPE (v2, v3, stable, infinityCl, infinityBin, infinityStable)', () => {})
  it('should default unknown pool type to PoolType.V3', () => {})
  it('should parse gas_use_estimate as BigInt', () => {})
  it('should pass through price_impact_bps', () => {})
  it('should infer route type as single protocol name when all pools same type', () => {})
  it('should infer route type as "mixed" when pools have different types', () => {})

  // --- Edge cases ---
  it('should return undefined when response has error field', () => {})
  it('should return undefined when trades array is empty', () => {})
  it('should return undefined when trades is undefined', () => {})
  it('should return undefined when best trade has no routes', () => {})
  it('should handle route with single hop (1 pool, 2 tokens)', () => {})
  it('should handle route with many hops (5+ pools)', () => {})
  it('should handle missing optional fields (gas_use_estimate_usd, price_impact_bps)', () => {})
})
```

#### 2. `AggregatorService.test.ts`

```typescript
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { TradeType } from '@pancakeswap/swap-sdk-core'
import { AggregatorService } from './AggregatorService'

describe('AggregatorService', () => {
  // --- Request construction ---
  it('should build correct query params for exact-input', () => {})
  it('should build correct query params for exact-output', () => {})
  it('should default gas_price_wei to "0" when not provided', () => {})
  it('should pass abort signal to fetch', () => {})

  // --- Response handling ---
  it('should return InterfaceOrder on success', () => {})
  it('should return undefined when deserializer returns undefined', () => {})

  // --- Error handling ---
  it('should throw on non-ok HTTP status', () => {})
  it('should throw on response with error field', () => {})
  it('should throw on network failure', () => {})
  it('should abort fetch when signal is triggered', () => {})
})
```

#### 3. `findBestQuote.test.ts`

```typescript
describe('findBestQuote', () => {
  // --- Comparison logic ---
  it('should pick the quote with higher output for exact-input', () => {})
  it('should pick the quote with lower input for exact-output', () => {})
  it('should return the only successful result when others are Fail', () => {})
  it('should return the only successful result when others are Pending', () => {})
  it('should return undefined when all results are Fail', () => {})
  it('should return undefined when all results are Pending', () => {})
  it('should return undefined when all results are Nothing', () => {})
  it('should ignore Fail/Pending/Nothing results in comparison', () => {})

  // --- Edge cases ---
  it('should handle single result input', () => {})
  it('should handle two results with equal output amounts', () => {})
})
```

### Test checklist

- [ ] `deserializeAggregatorResponse` — happy path (single route, multi-route, exact-output)
- [ ] `deserializeAggregatorResponse` — pool type mapping (all 6 Protocol values + unknown fallback)
- [ ] `deserializeAggregatorResponse` — edge cases (error, empty, missing fields)
- [ ] `AggregatorService` — request params construction
- [ ] `AggregatorService` — success / error / abort handling
- [ ] `findBestQuote` — comparison logic (exact-input, exact-output, mixed states)
- [ ] `findBestQuote` — edge cases (single input, equal amounts, all-fail)
- [ ] All tests pass: `pnpm --filter @pancakeswap/aggregator-sdk test`
- [ ] All tests pass: `pnpm --filter @pancakeswap/web test -- --run quoter/utils/__test__/findBestQuote`

---

## Implementation Order

1. **Backend** — Enhance aggregator API response (Step 1 checklist)
2. **Frontend** — Create `@pancakeswap/aggregator-sdk` package with `AggregatorService`, types, and deserializer (Step 2a + Step 3)
3. **Frontend** — Write unit tests for `deserializeAggregatorResponse` and `AggregatorService`
4. **Frontend** — Create `bestAggregatorQuoteAtom.ts` importing SDK (Step 2b)
5. **Frontend** — Extract `findBestQuote` to shared util + write unit tests
6. **Frontend** — Modify `bestCrossChainQuoteAtom` — race aggregator + PCSX, fallback to `bestSameChainAtom` (Step 4)
7. **Frontend** — Update `useSingleTokenSwapInfo.ts` import
8. **Frontend** — Delete unused old atoms: `bestAMMTrade*`, `bestRoutingSDKTradeAtom` (Step 7)
9. **Frontend** — Run full test suite, test swap UI end-to-end
