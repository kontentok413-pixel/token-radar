# Token Radar (`token-radar-01`)

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kontentok413-pixel/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/kontentok413-pixel/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard)

Pre-token DeFi protocol valuation radar and category-tailored farming planner built for the [make.fun `token-radar-01` bounty](https://make.fun/bounty/token-radar-01).

## Overview

- **Calibrated Valuation Model (`lib/model.ts`)**: Scores all 198 rankable pre-token protocols uniformly (requiring no recorded token and clearing the watchlist exclusion rule for bridges, wrapped/staked products, exchanges, and versioned releases) using category median `mcap_usd / tvl_usd` multiples calibrated from live-token protocols in the snapshot (falling back to the global median when a category has fewer than 3 live examples), multiplied by a clamped 7-day growth factor and an age-based maturity factor.
- **Per-Protocol Farm Plans (`lib/model.ts` & `dashboard/app.js`)**: Generates 5-6 concrete, category-specific action steps (covering `Dexs`, `Lending`, `Yield`, `RWA`, `Bridge`, and trading/other templates) scaled by TVL capital tier, primary/secondary chain gas economics, and protocol age.
- **Static Dark-Theme Dashboard (`dashboard/`)**: Vanilla HTML/CSS/JS with zero network calls and zero frameworks. Features a live model sandbox (`growth_weight` and `maturity_strength` sliders with live re-ranking), a plain-English **What counts as pre-token** section, an 8-column sortable pre-token table, filters for category, chain, free-text search, token status, and watchlist, a per-protocol detail drawer with factor breakdown, and a clearly separated **Launched & Excluded Reference** section labelled by set-aside reason.

## Run Command

Requires Node 24 (standard library only, no build step or dependencies):

```bash
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /home/hatch/workspace/makefun/token-radar-01-kit/input/snapshot.json
```

## Bounty Details

- **Bounty**: [https://make.fun/bounty/token-radar-01](https://make.fun/bounty/token-radar-01)
- **Referral Code**: `x941ctam`
- **License**: MIT ([LICENSE](LICENSE))
