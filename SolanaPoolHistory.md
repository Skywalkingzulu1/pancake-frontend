# Solana Pool Transaction History — Implementation Document

**Ticket:** [PAN-10699 — Solana Pool Transaction History](https://linear.app/pancakeswap/issue/PAN-10699/solana-pool-transaction-history)
**Figma (Full Page):** [Full page view](https://www.figma.com/design/zoloLFJ9sRlHveJmAIn1M2/%F0%9F%9A%9C-Farms---Liquidity-2026?node-id=2583-254584&m=dev)
**Figma (History Component):** [History list component](https://www.figma.com/design/zoloLFJ9sRlHveJmAIn1M2/%F0%9F%9A%9C-Farms---Liquidity-2026?node-id=2583-254795&m=dev)

---

## 1. Overview

Add a **History** card to the bottom of the **Solana Position Detail page** (`SolanaV3Position`). This card displays recent pool-level transactions (swaps, adds, removes) fetched from the PancakeSwap Explorer API. The Figma full-page view (node `2583:254584`) shows this history section beneath the Position and Earnings cards on a Solana position detail page.

> **Note:** The Figma full-page context shows a position detail layout (with position value, earnings, and harvest buttons), which corresponds to `SolanaV3Position.tsx` at route `/liquidity/position/v3/solana/{poolId}/{mintId}`. The ticket title says "Solana Pool Transaction History" — the component fetches by `poolId`, so it shows all recent pool transactions, not just those for the specific position.

---

## 2. API Research

### Endpoint

```
GET https://explorer.pancakeswap.com/api/cached/tx/v3/sol/recent?poolId={poolId}
```

### Response Format

Returns a **flat JSON array** of transaction objects (no wrapper/envelope). Typical response contains ~50 items.

```typescript
interface SolanaPoolTransaction {
  id: string                    // Solana tx signature
  type: "swap" | "mint" | "burn"
  transactionHash: string       // Same as id for Solana
  poolId: string                // Pool address
  amount0: string               // e.g. "-0.542438228" (signed)
  amount1: string               // e.g. "48.473773" (signed)
  amountUSD: string             // e.g. "48.442682267738588423"
  origin: string                // Sender wallet address
  recipient: string             // Recipient wallet address
  timestamp: string             // ISO 8601, e.g. "2026-03-13T09:34:11.000Z"
  token0: { id: string; name: string; symbol: string; decimals: number }
  token1: { id: string; name: string; symbol: string; decimals: number }
}
```

### Pagination Support: **None**

Tested the following query parameters — all returned identical ~36KB responses (~50 items):

| Parameter Tested | Result |
|-----------------|--------|
| `?poolId=...` (baseline) | 36,769 bytes |
| `?poolId=...&cursor=5` | 36,625 bytes |
| `?poolId=...&limit=5` | 36,644 bytes |
| `?poolId=...&page=2` | 36,644 bytes |

The small size differences are due to real-time data changing between requests. **The API does not support server-side pagination.** It returns a fixed window of the most recent ~50 transactions.

**Implication:** Client-side pagination is needed. Show 3 items initially; each "Show More" click (`Button` with `variant="textPrimary60"`) reveals 3 more from the already-fetched array.

---

## 3. Existing Code Analysis

### Data Fetching (Already Works for Solana)

The existing `usePoolTransactions` hook in `apps/web/src/views/PoolDetail/hooks/usePoolTransactions.ts` already supports Solana:

- `chainIdToExplorerInfoChainName` maps `NonEVMChainId.SOLANA → 'sol'` (line 107 of `state/info/api/client.ts`)
- `explorerApiClient.GET('/cached/tx/v3/{chainName}/recent', { params: { path: { chainName: 'sol' }, query: { pool: poolId } } })` serves Solana transactions
- The same `Transaction` type from `views/PoolDetail/components/Transactions/type.ts` is reusable

### Reference Component: `TransactionListItemV2`

File: `packages/widgets-internal/components/TransactionList/TransactionListItemV2.tsx`

Key references to match:
- **Checkmark icon:** `<CheckmarkCircleFillIcon width="24px" color="positive60" />`  → Figma uses 16px, so use `width="16px"`
- **Color `positive60`:** Light theme `#129E7D`, dark theme `#3DDBB5`

### Target Page: `SolanaV3Position.tsx`

File: `apps/web/src/views/PositionSolana/SolanaV3Position.tsx`

Current structure:
```
StyledPage
└── AutoColumn (gap 16px/32px)
    ├── BreadcrumbNav
    ├── PoolInfoCard
    └── AutoColumn (gap lg)
        └── Grid (2fr 1fr)
            ├── PositionChart
            └── PositionCard
    // ← History card goes HERE
```

### Theme Color Mapping

| Figma Token | Hex (Light) | Theme Color |
|-------------|-------------|-------------|
| V1/Fill/Secondary (`#7A6EAA`) | `#7A6EAA` | `textSubtle` |
| V1/Fill/Primary (`#280D5F`) | `#280D5F` | `text` |
| V1/Main/Card primary (`#FFFFFF`) | `#FFFFFF` | `card` / `backgroundAlt` |
| V1/Main/Card border (`#E7E3EB`) | `#E7E3EB` | `cardBorder` |
| V1/Global/Positive (`#31D0AA`) | `#31D0AA` | `success` |
| V2 Expanded/Positive/60 (`#129E7D`) | `#129E7D` | `positive60` |
| Pretitle font | 12px, SemiBold, uppercase, letter-spacing 2px | Custom styled `Text` |
| Small font | 14px, Regular | `fontSize="14px"` |
| Body font | 16px, Regular / SemiBold for amounts | `fontSize="16px"` |

---

## 4. Component Design

### 4.1 File Structure

```
apps/web/src/views/PositionSolana/
├── components/
│   └── HistoryList.tsx         ← New component
├── hooks/
│   └── usePoolHistory.ts       ← New hook (thin wrapper around fetchPoolTransactions)
└── SolanaV3Position.tsx         ← Modified to include HistoryList
```

### 4.2 `usePoolHistory` Hook

A focused hook that wraps the existing `fetchPoolTransactions`:

```typescript
// apps/web/src/views/PositionSolana/hooks/usePoolHistory.ts

import { Protocol } from '@pancakeswap/farms'
import { useQuery } from '@tanstack/react-query'
import { chainIdToExplorerInfoChainName } from 'state/info/api/client'
import { components } from 'state/info/api/schema'
import { fetchPoolTransactions } from 'views/PoolDetail/hooks/usePoolTransactions'

export const usePoolHistory = (poolId?: string, chainId?: number) => {
  const chainName = chainId ? chainIdToExplorerInfoChainName[chainId] : undefined
  return useQuery({
    queryKey: ['poolHistory', chainName, poolId],
    queryFn: ({ signal }) =>
      fetchPoolTransactions(
        poolId!,
        Protocol.V3,
        chainName! as components['schemas']['ChainName'],
        chainId!,
        signal,
      ),
    enabled: !!poolId && !!chainName && !!chainId,
  })
}
```

### 4.3 `HistoryList` Component

```typescript
// apps/web/src/views/PositionSolana/components/HistoryList.tsx

import { useTranslation } from '@pancakeswap/localization'
import {
  AutoColumn,
  Card,
  CardBody,
  CheckmarkCircleFillIcon,
  FlexGap,
  Text,
  Button,
  Spinner,
  Flex,
} from '@pancakeswap/uikit'
import { formatNumber } from '@pancakeswap/utils/formatNumber'
import dayjs from 'dayjs'
import advancedFormat from 'dayjs/plugin/advancedFormat'
import { useState, useMemo } from 'react'
import { getBlockExploreLink } from 'utils'
import { Transaction, TransactionType } from 'views/PoolDetail/components/Transactions/type'
import { usePoolHistory } from '../hooks/usePoolHistory'

dayjs.extend(advancedFormat)

const ITEMS_PER_PAGE = 3

interface HistoryListProps {
  poolId?: string
  chainId?: number
}

export const HistoryList: React.FC<HistoryListProps> = ({ poolId, chainId }) => {
  const { t } = useTranslation()
  const { data: transactions, isLoading } = usePoolHistory(poolId, chainId)
  const [visibleCount, setVisibleCount] = useState(ITEMS_PER_PAGE)

  const visibleTxs = useMemo(
    () => transactions?.slice(0, visibleCount) ?? [],
    [transactions, visibleCount],
  )

  const hasMore = (transactions?.length ?? 0) > visibleCount

  if (isLoading) {
    return (
      <Card>
        <CardBody>
          <Flex justifyContent="center" py="24px">
            <Spinner />
          </Flex>
        </CardBody>
      </Card>
    )
  }

  if (!transactions?.length) return null

  return (
    <Card>
      <CardBody padding="16px">
        <AutoColumn gap="8px">
          {/* Header */}
          <Text
            fontSize="12px"
            fontWeight={600}
            color="textSubtle"
            textTransform="uppercase"
            style={{ letterSpacing: '0.24px' }}
          >
            {t('History')}
          </Text>

          {/* Transaction items */}
          {visibleTxs.map((tx) => (
            <HistoryItem key={tx.id} tx={tx} chainId={chainId} />
          ))}

          {/* Show More button (client-side pagination) */}
          {hasMore && (
            <Button
              variant="textPrimary60"
              onClick={() => setVisibleCount((prev) => prev + ITEMS_PER_PAGE)}
              width="100%"
            >
              {t('Show More')}
            </Button>
          )}
        </AutoColumn>
      </CardBody>
    </Card>
  )
}

function HistoryItem({ tx, chainId }: { tx: Transaction; chainId?: number }) {
  const timestamp = dayjs.unix(tx.timestamp).format('MMMM Do YYYY, HH:mm')
  const absAmount0 = Math.abs(tx.amount0)
  const absAmount1 = Math.abs(tx.amount1)

  const actionText = getActionText(tx.type)

  const explorerLink = chainId
    ? getBlockExploreLink(tx.transactionHash, 'transaction', chainId)
    : undefined

  return (
    <AutoColumn gap="0px">
      <Text fontSize="14px" color="textSubtle">
        {timestamp}
      </Text>
      <FlexGap
        gap="4px"
        alignItems="center"
        as={explorerLink ? 'a' : 'div'}
        href={explorerLink}
        target="_blank"
        rel="noopener noreferrer"
        style={{ textDecoration: 'none', cursor: explorerLink ? 'pointer' : 'default' }}
      >
        <CheckmarkCircleFillIcon width="16px" color="positive60" flexShrink={0} />
        <Text fontSize="16px" color="text">
          <Text as="span" bold fontSize="16px">
            {formatNumber(absAmount0, { maximumSignificantDigits: 6 })} {tx.token0.symbol}
          </Text>
          {' and '}
          <Text as="span" bold fontSize="16px">
            {formatNumber(absAmount1, { maximumSignificantDigits: 6 })} {tx.token1.symbol}
          </Text>
          {` ${actionText}`}
        </Text>
      </FlexGap>
    </AutoColumn>
  )
}

function getActionText(type: TransactionType): string {
  switch (type) {
    case TransactionType.Add:
      return 'added to the pool'
    case TransactionType.Remove:
      return 'removed from the pool'
    case TransactionType.Swap:
      return 'swapped in the pool'
    default:
      return ''
  }
}
```

### 4.4 Integration in `SolanaV3Position.tsx`

```diff
 import { BreadcrumbNav } from './components/BreadcrumbNav'
 import { PoolInfoCard } from './components/PoolInfoCard'
 import { PositionChart } from './components/PositionChart'
 import { useSolanaV3Position } from './hooks/useSolanaV3Position'
 import { PositionCard } from './components/PositionCard'
 import { usePoolInfoByQuery } from './hooks/usePoolInfoByQuery'
+import { HistoryList } from './components/HistoryList'

 export const SolanaV3Position = () => {
   const { poolId, mintId } = useSolanaV3PositionIdRouteParams()
   const position = useSolanaV3Position(mintId)
   const poolInfo = usePoolInfoByQuery()
+  const chainId = poolInfo?.chainId

   const { isMobile, isMd } = useMatchBreakpoints()
   const isSmallScreen = isMobile || isMd
   return (
     <StyledPage>
       <AutoColumn gap={['16px', null, null, '32px']}>
         <BreadcrumbNav />
         <PoolInfoCard />
         <AutoColumn gap="lg">
           <Grid gridGap="24px" gridTemplateColumns={['1fr', '1fr', '1fr', '2fr 1fr']}>
             {position && poolInfo && poolId && (
               <PositionChart poolId={poolId} position={position} poolInfo={poolInfo.rawPool} />
             )}
             {position && poolInfo && poolId && (
               <PositionCard
                 position={position}
                 poolInfo={poolInfo}
                 style={{ order: isSmallScreen ? -1 : 0 }}
               />
             )}
           </Grid>
         </AutoColumn>
+        <HistoryList poolId={poolId} chainId={chainId} />
       </AutoColumn>
     </StyledPage>
   )
 }
```

---

## 5. Visual Specification (from Figma)

### Card Container
- **Background:** `theme.colors.card` (white in light, dark in dark)
- **Border:** 1px solid `theme.colors.cardBorder` + 2px bottom border
- **Border radius:** 24px
- **Padding:** 16px
- **Gap between items:** 8px

### Header ("HISTORY")
- **Font:** Kanit SemiBold, 12px, uppercase
- **Color:** `textSubtle` (`#7A6EAA` light / `#B8ADD2` dark)
- **Letter spacing:** 0.24px (or `2px` as shown in Figma Pretitle token — verify against live Figma; the component code uses `0.24px`)

### Transaction Item
- **Timestamp line:** Kanit Regular, 14px, `textSubtle` color
  - Format: `"MMMM Do YYYY, HH:mm"` → e.g. "June 19th 2025, 17:17"
- **Content line:** Row with 4px gap
  - **Icon:** `CheckmarkCircleFillIcon`, 16px × 16px, `color="positive60"`
    - Light: `#129E7D`
    - Dark: `#3DDBB5`
  - **Text:** 16px, `text` color (`#280D5F` light / white dark)
    - Amount tokens in **bold** (SemiBold 600)
    - Connecting words ("and", "added to the pool") in regular weight

---

## 6. Edge Cases & Considerations

| Scenario | Handling |
|----------|----------|
| No transactions returned | Don't render the History card at all |
| API error | Don't render the History card (fail silently, consistent with other components) |
| Loading state | Show `<Spinner />` inside a card |
| Long transaction list (~50 items) | Client-side pagination: show 3 initially, each "Show More" click reveals 3 more |
| Transaction type: swap | "X TOKEN0 and Y TOKEN1 swapped in the pool" |
| Transaction type: mint | "X TOKEN0 and Y TOKEN1 added to the pool" |
| Transaction type: burn | "X TOKEN0 and Y TOKEN1 removed from the pool" |
| Negative amounts | Display absolute values (the API returns signed amounts) |
| Transaction link | Clicking a row opens Solana Explorer in new tab via `getBlockExploreLink` |
| Responsive (mobile) | Full-width card, text wraps naturally |

---

## 7. Dependencies

All dependencies already exist in the project — no new packages needed:

- `@pancakeswap/uikit` — Card, CardBody, Text, FlexGap, AutoColumn, CheckmarkCircleFillIcon, Button, Spinner
- `@pancakeswap/localization` — useTranslation
- `@pancakeswap/utils` — formatNumber
- `@tanstack/react-query` — useQuery
- `dayjs` + `dayjs/plugin/advancedFormat` — timestamp formatting
- `views/PoolDetail/hooks/usePoolTransactions` — reuse `fetchPoolTransactions`
- `state/info/api/client` — `chainIdToExplorerInfoChainName`, `explorerApiClient`

---

## 8. Summary of Changes

| File | Action |
|------|--------|
| `apps/web/src/views/PositionSolana/hooks/usePoolHistory.ts` | **New** — Hook wrapping `fetchPoolTransactions` |
| `apps/web/src/views/PositionSolana/components/HistoryList.tsx` | **New** — History card UI component |
| `apps/web/src/views/PositionSolana/SolanaV3Position.tsx` | **Modified** — Import and render `<HistoryList />` at bottom |
