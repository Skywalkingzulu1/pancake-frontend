# Split Route (Multi-Route) Support

## Sample Response

The aggregator backend returns split routes — a trade split across multiple paths:

```json
{
  "trades": [
    {
      "trade_type": "ExactInput",
      "input_amount": "12000000000000000000",
      "output_amount": "18958188605765097",
      "gas_use_estimate": 1175000,
      "routes": [
        {
          "percent": 30.0,
          "input_amount": "3600000000000000000",
          "output_amount": "5684905300861810",
          "gas_use_estimate": 370000,
          "path": ["0x55d398...USDT", "0x8AC76a...USDC", "0xbb4CdB...WBNB"],
          "pools": ["0xEc6557...", "0xd99c7F..."]
        },
        {
          "percent": 40.0,
          "input_amount": "4800000000000000000",
          "output_amount": "7591220267352993",
          "gas_use_estimate": 435000,
          "path": ["0x55d398...USDT", "0x8AC76a...USDC", "0xbb4CdB...WBNB"],
          "pools": ["0x3EFebC...", "0xd99c7F..."]
        },
        {
          "percent": 30.0,
          "input_amount": "3600000000000000000",
          "output_amount": "5682063037550294",
          "gas_use_estimate": 370000,
          "path": ["0x55d398...USDT", "0x1AF3F3...DAI", "0xbb4CdB...WBNB"],
          "pools": ["0xf6f5CE...", "0xc7c3cC..."]
        }
      ]
    }
  ]
}
```

## Gap Analysis: Lean vs Enriched Format

The current `deserializeAggregatorResponse` expects the enriched format from plan.md. The lean backend response differs in several ways:


| Field                        | Enriched (what code expects)    | Lean (what backend sends) |
| ---------------------------- | ------------------------------- | ------------------------- |
| `path[]`                     | `{ address, decimals, symbol }` | `string` (bare address)   |
| `pools[]`                    | `{ address, type, fee }`        | `string` (bare address)   |
| `gas_use_estimate`           | `string` (BigInt-safe)          | `number`                  |
| `trade_type`                 | `"exact_input"`                 | `"ExactInput"`            |
| Per-route `gas_use_estimate` | not in type                     | present                   |
| `gas_use_estimate_usd`       | present                         | absent                    |
| `price_impact_bps`           | present                         | absent                    |


**The lean format is insufficient for the frontend.** Without `decimals`/`symbol` on path tokens, we cannot construct `Token` / `CurrencyAmount` objects. Without `type` on pools, we cannot render `PoolTypeIcon` or determine `RouteType`. The backend must return the enriched format.

## Backend Requirements

The backend must return the enriched format for each route. The only **new** field vs plan.md is `gas_use_estimate` per route:

```json
{
  "trades": [
    {
      "trade_type": "exact_input",
      "input_amount": "12000000000000000000",
      "output_amount": "18958188605765097",
      "gas_use_estimate": "1175000",
      "price_impact_bps": 3,
      "routes": [
        {
          "percent": 30.0,
          "input_amount": "3600000000000000000",
          "output_amount": "5684905300861810",
          "gas_use_estimate": "370000",
          "path": [
            { "address": "0x55d398...", "decimals": 18, "symbol": "USDT" },
            { "address": "0x8AC76a...", "decimals": 18, "symbol": "USDC" },
            { "address": "0xbb4CdB...", "decimals": 18, "symbol": "WBNB" }
          ],
          "pools": [
            { "address": "0xEc6557...", "type": "v3", "fee": 500 },
            { "address": "0xd99c7F...", "type": "v3", "fee": 500 }
          ]
        }
      ]
    }
  ]
}
```

## What Already Works

The current deserializer already handles multiple routes correctly:

- **Route iteration** — `best.routes.map(...)` processes any number of routes
- **Per-route tokens** — each route builds its own `routeTokens` from `route.path`
- **Per-route amounts** — `routeInputAmount` / `routeOutputAmount` built per route
- `**percent`** — passed through from each route
- `**RouteType` inference** — `toRouteType(route.pools)` runs independently per route
- **Different intermediate tokens** — each route has its own `path`, so USDT→USDC→WBNB and USDT→DAI→WBNB are handled correctly

The UI also already supports it:

- `RoutesBreakdown` shows "N Separate Routes" when `routes.length > 1`
- `RouteDisplayModal` maps over all routes and renders each independently
- `RouteDisplayView` shows the `percent` badge per route

## Code Changes Needed

### 1. Type: add per-route `gas_use_estimate`

**File:** `packages/aggregator-sdk/src/types.ts`

```diff
 export interface AggregatorRoute {
   percent: number
   input_amount: string
   output_amount: string
+  gas_use_estimate?: string
   path: AggregatorTokenInfo[]
   pools: AggregatorPoolInfo[]
 }
```

### 2. Deserializer: use per-route gas estimate

**File:** `packages/aggregator-sdk/src/deserializeAggregatorResponse.ts`

Currently hardcoded to `0n`:

```typescript
gasUseEstimate: 0n,
```

Change to:

```typescript
const routeGasEstimate = BigInt(route.gas_use_estimate ?? '0')
// ...
gasUseEstimate: routeGasEstimate,
```

This matters because `getVerifiedTrade.ts` reads `r.gasUseEstimate` per route and uses it in `reviseGasUseEstimate` to compute gas-adjusted amounts.

### 3. Bug fix: pool `token0` / `token1` assignment

**File:** `packages/aggregator-sdk/src/deserializeAggregatorResponse.ts`

Current code assigns route-level first/last tokens to every pool:

```typescript
pools: route.pools.map((p) => ({
  address: p.address as `0x${string}`,
  type: toPoolType(p.type),
  fee: p.fee ?? 0,
  token0: routeTokens[0],                        // always route input
  token1: routeTokens[routeTokens.length - 1],   // always route output
})),
```

For a multi-hop route USDT → USDC → WBNB with pools `[P1, P2]`:

- P1 (USDT/USDC) gets `token0: USDT, token1: WBNB` — **wrong**, should be `USDT, USDC`
- P2 (USDC/WBNB) gets `token0: USDT, token1: WBNB` — **wrong**, should be `USDC, WBNB`

Fix — use adjacent path tokens (pool `i` connects `path[i]` to `path[i+1]`):

```typescript
pools: route.pools.map((p, i) => ({
  address: p.address as `0x${string}`,
  type: toPoolType(p.type),
  fee: p.fee ?? 0,
  token0: routeTokens[i],
  token1: routeTokens[i + 1],
})),
```

> This bug affects existing multi-hop single routes too, not just split routes.

### 4. Validation: reject malformed routes

**File:** `packages/aggregator-sdk/src/deserializeAggregatorResponse.ts`

Add validation after extracting `best`:

```typescript
const best = json.trades[0]
if (!best?.routes?.length) return undefined

for (const route of best.routes) {
  if (route.path.length < 2 || route.pools.length !== route.path.length - 1) {
    return undefined
  }
}
```

### 5. Remove unused gas fields from per-route output

**NOTE investigation: are `gasUseEstimateBase`, `gasUseEstimateQuote`, `inputAmountWithGasAdjusted`, `outputAmountWithGasAdjusted` needed?**

Traced all consumers:

| Consumer | Field | Used? | Detail |
|---|---|---|---|
| `getVerifiedTrade.ts` | per-route `gasUseEstimateBase`, `gasUseEstimateQuote`, `inputAmountWithGasAdjusted`, `outputAmountWithGasAdjusted` | **Dead code** — not imported anywhere | Can ignore |
| `getBetterQuoteTrade` | trade-level `inputAmountWithGasAdjusted`, `outputAmountWithGasAdjusted` | **Never read** — only used when `factorGasCost=true`, but `UseBetterQuoteOptions` types it as `factorGasCost?: false` | Can ignore |
| `useAutoSlippage.tsx` | trade-level `gasUseEstimateBase` | **Read but zero** — `isV4Trade` guard passes (`'gasUseEstimate' in trade && !('orderInfo' in trade)`), but value is `CurrencyAmount(0)` → falls through to native gas heuristic | Harmless zero, keep for type compat |

**Conclusion: per-route gas fields are dead weight.** Remove from the per-route output. Keep trade-level fields for `useAutoSlippage` type compatibility (zero values are harmless — `useAutoSlippage` falls through to native gas heuristic).

### Summary diff

The full change to `deserializeAggregatorResponse.ts`:

```diff
 const routes = best.routes.map((route) => {
   const routeTokens = route.path.map((t) => new Token(chainId, t.address as `0x${string}`, t.decimals, t.symbol))
   const routeInputAmount = CurrencyAmount.fromRawAmount(routeTokens[0], route.input_amount)
   const routeOutputAmount = CurrencyAmount.fromRawAmount(routeTokens[routeTokens.length - 1], route.output_amount)
+  const routeGasEstimate = BigInt(route.gas_use_estimate ?? '0')

   return {
     type: toRouteType(route.pools),
-    pools: route.pools.map((p) => ({
+    pools: route.pools.map((p, i) => ({
       address: p.address as `0x${string}`,
       type: toPoolType(p.type),
       fee: p.fee ?? 0,
-      token0: routeTokens[0],
-      token1: routeTokens[routeTokens.length - 1],
+      token0: routeTokens[i],
+      token1: routeTokens[i + 1],
     })),
     path: routeTokens,
     percent: route.percent,
     inputAmount: routeInputAmount,
     outputAmount: routeOutputAmount,
-    gasUseEstimate: 0n,
-    gasUseEstimateBase: CurrencyAmount.fromRawAmount(routeTokens[0], 0),
-    gasUseEstimateQuote: CurrencyAmount.fromRawAmount(routeTokens[routeTokens.length - 1], 0),
-    inputAmountWithGasAdjusted: routeInputAmount,
-    outputAmountWithGasAdjusted: routeOutputAmount,
+    gasUseEstimate: routeGasEstimate,
   }
 })
```

### Files unchanged


| File                         | Why                                              |
| ---------------------------- | ------------------------------------------------ |
| `AggregatorService.ts`       | Passes response to deserializer — no change      |
| `bestAggregatorQuoteAtom.ts` | Calls `AggregatorService.getQuote()` — no change |
| `bestCrossChainAtom.ts`      | Races atom results — no change                   |
| `RoutesBreakdown.tsx`        | Already handles `routes.length > 1`              |
| `RouteDisplayModal.tsx`      | Already maps over all routes                     |
| All other UI components      | No change                                        |


## Tests

### New test fixture

```typescript
const DAI = { address: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', decimals: 18, symbol: 'DAI' }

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
```

### New test cases

```typescript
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

    // Route 0: USDT → USDC → WBNB, pools [P0, P1]
    const r0 = result!.trade.routes[0]
    expect(r0.pools[0].token0.symbol).toBe('USDT')
    expect(r0.pools[0].token1.symbol).toBe('USDC')
    expect(r0.pools[1].token0.symbol).toBe('USDC')
    expect(r0.pools[1].token1.symbol).toBe('WBNB')

    // Route 2: USDT → DAI → WBNB, pools [P0, P1]
    const r2 = result!.trade.routes[2]
    expect(r2.pools[0].token0.symbol).toBe('USDT')
    expect(r2.pools[0].token1.symbol).toBe('DAI')
    expect(r2.pools[1].token0.symbol).toBe('DAI')
    expect(r2.pools[1].token1.symbol).toBe('WBNB')
  })

  it('should infer route type independently per route', () => {
    const result = deserializeAggregatorResponse(makeSplitRouteResponse(), 56, TradeType.EXACT_INPUT)

    expect(result!.trade.routes[0].type).toBe(RouteType.V3)      // all v3
    expect(result!.trade.routes[1].type).toBe(RouteType.V3)      // all v3
    expect(result!.trade.routes[2].type).toBe(RouteType.MIXED)   // stable + v3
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
```

### Existing tests to update

The `token0`/`token1` bug fix will affect the existing multi-hop test (`makeMultiRouteResponse`, route with path `[WBNB, USDC, USDT]`). If any test asserts on `token0`/`token1`, it will need to be updated to expect adjacent tokens instead of route endpoints.