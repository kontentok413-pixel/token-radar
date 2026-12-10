// Token Radar's calibrated valuation model and per-category farm planner.
//
// A protocol is rankable only when it records no token (mcap_usd, gecko_id, and symbol all null)
// AND passes the uniform exclusion rule below. Protocols that fail the rule are set aside into the
// Launched & Excluded Reference with an explicit reason and never enter the ranked board.
//
// Calibration:
//   For each category, compute the median (mcap_usd / tvl_usd) across all live-token protocols in
//   that category that have positive mcap_usd and tvl_usd. When a category has fewer than
//   MIN_CATEGORY_SAMPLES live examples, fall back to the global median across all live-token rows.
//
// Implied value:
//   base         = tvl_usd * category_multiple
//   growth_pct   = clamp(change_7d ?? 0, growth_floor, growth_cap)
//   growth_mult  = 1 + (growth_pct / 100) * growth_weight
//   maturity_mult= (1 - maturity_strength) + (min(age_days ?? unknown_age_days, maturity_days) / maturity_days) * maturity_strength
//   implied      = max(1, round(base * growth_mult * maturity_mult))

/** The snapshot's protocol entry: the ten fields carried by snapshot.json. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Tunable model constants exposed in the dashboard formula and live sandbox. */
export interface ModelConstants {
  min_category_samples: number;
  global_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_strength: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const DEFAULT_MODEL: Omit<ModelConstants, 'global_multiple'> = {
  min_category_samples: 3,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_strength: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

export const MODEL_VERSION = 'radar-2-calibrated';

/** Calibrated multiple record for one category. */
export interface CategoryMultiple {
  category: string;
  sample_count: number;
  multiple: number;
  source: 'category' | 'global';
}

/** A farm step: concrete action, approximate cost, and time commitment. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: every ranked pre-token protocol. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  is_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    multiple_source: 'category' | 'global';
    category_samples: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** Compact pre-token row serialized to data.js for the dashboard. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  is_watchlist: boolean;
  category_multiple: number;
  multiple_source: 'category' | 'global';
  category_samples: number;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
}

/** Why a snapshot protocol is set aside rather than ranked on the pre-token board. */
export type ExclusionReason =
  | 'already-traded token'
  | 'wrapped product'
  | 'staked product'
  | 'bridge'
  | 'exchange'
  | 'versioned product';

/** Live-token or excluded protocol set aside into the Launched & Excluded reference section. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  listed_at: string | null;
  symbol: string | null;
  exclusion_reason: ExclusionReason;
}

/** Everything the dashboard renders from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  category_multiples: CategoryMultiple[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot cannot be scored by this model. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Statistical median of a non-empty numeric array. */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Whole day count from `listedAt` to `asOf`, clamped at zero; null when absent or invalid. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const VERSION_MARKER_RE = /\s(?:V\d+(?:\.\d+)?|v\d+(?:\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD_RE = /\bwrapped\b/i;
const STAKED_WORD_RE = /\b(?:staked|staking)\b/i;
const EXCHANGE_PREFIX_RE = /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Uniformly evaluate whether a protocol is excluded from the pre-token board using only snapshot
 * fields. Returns the set-aside reason, or null when the protocol is rankable.
 */
export function exclusionReason(p: SnapshotProtocol): ExclusionReason | null {
  if (!isPreToken(p)) return 'already-traded token';
  if (WRAPPED_WORD_RE.test(p.name)) return 'wrapped product';
  if (
    (p.category !== null && (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Restaked BTC')) ||
    STAKED_WORD_RE.test(p.name)
  ) {
    return 'staked product';
  }
  if (p.category === 'Bridge' || p.category === 'Canonical Bridge') return 'bridge';
  if (p.category === 'CEX' || EXCHANGE_PREFIX_RE.test(p.name)) return 'exchange';
  if (VERSION_MARKER_RE.test(p.name)) return 'versioned product';
  return null;
}

/** True only when a protocol records no token and clears every exclusion check. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/** Calibrate category mcap/TVL medians and global fallback from live protocols in the snapshot. */
export function calibrateMultiples(
  snapshot: Snapshot,
  minSamples: number = DEFAULT_MODEL.min_category_samples,
): { globalMultiple: number; byCategory: Map<string, CategoryMultiple>; list: CategoryMultiple[] } {
  const allRatios: number[] = [];
  const catRatios = new Map<string, number[]>();
  const allCategories = new Set<string>();

  for (const p of snapshot.protocols) {
    const cat = p.category ?? 'Other';
    allCategories.add(cat);
    if (!isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      const ratio = p.mcap_usd / p.tvl_usd;
      allRatios.push(ratio);
      const list = catRatios.get(cat);
      if (list) list.push(ratio);
      else catRatios.set(cat, [ratio]);
    }
  }

  const globalMultiple = allRatios.length > 0 ? round6(median(allRatios)) : 0.25;
  const byCategory = new Map<string, CategoryMultiple>();

  for (const cat of [...allCategories].sort()) {
    const samples = catRatios.get(cat) ?? [];
    const useCategory = samples.length >= minSamples;
    const entry: CategoryMultiple = {
      category: cat,
      sample_count: samples.length,
      multiple: useCategory ? round6(median(samples)) : globalMultiple,
      source: useCategory ? 'category' : 'global',
    };
    byCategory.set(cat, entry);
  }

  const list = [...byCategory.values()].sort(
    (a, b) => b.sample_count - a.sample_count || b.multiple - a.multiple || a.category.localeCompare(b.category),
  );
  return { globalMultiple, byCategory, list };
}

/** Score one protocol using its calibrated category multiple, 7d growth, and age maturity. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  catEntry: CategoryMultiple,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityFloor = 1 - model.maturity_strength;
  const ageRatio = Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days;
  const maturityMult = maturityFloor + ageRatio * model.maturity_strength;
  const base = protocol.tvl_usd * catEntry.multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age };
}

/**
 * Score and rank every eligible pre-token protocol in the snapshot. Protocols with a recorded
 * token or those failing the exclusion rule (bridges, wrapped/staked products, exchanges, and
 * versioned releases) are excluded here and routed to the reference table instead.
 */
export function buildBoard(
  snapshot: Snapshot,
  overrides: Partial<Omit<ModelConstants, 'global_multiple'>> = {},
): { board: BoardRow[]; model: ModelConstants; categoryMultiples: CategoryMultiple[] } {
  const parameters = { ...DEFAULT_MODEL, ...overrides };
  const calibration = calibrateMultiples(snapshot, parameters.min_category_samples);
  const model: ModelConstants = { ...parameters, global_multiple: calibration.globalMultiple };
  const watchlistSlugs = new Set(snapshot.watchlist);

  const candidates = snapshot.protocols.filter(isRankable);
  const evaluated = candidates.map((protocol) => {
    const categoryKey = protocol.category ?? 'Other';
    const multipleEntry = calibration.byCategory.get(categoryKey) ?? {
      category: categoryKey,
      sample_count: 0,
      multiple: calibration.globalMultiple,
      source: 'global' as const,
    };
    const valuation = impliedValue(protocol, snapshot.as_of, model, multipleEntry);
    return { protocol, multipleEntry, valuation };
  });

  evaluated.sort((left, right) => {
    if (right.valuation.implied !== left.valuation.implied) {
      return right.valuation.implied - left.valuation.implied;
    }
    return left.protocol.slug < right.protocol.slug ? -1 : left.protocol.slug > right.protocol.slug ? 1 : 0;
  });

  const board: BoardRow[] = evaluated.map((entry, index) => {
    const { protocol, multipleEntry, valuation } = entry;
    return {
      rank: index + 1,
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      change_7d: protocol.change_7d,
      mcap_usd: protocol.mcap_usd,
      listed_at: protocol.listed_at,
      gecko_id: protocol.gecko_id,
      symbol: protocol.symbol,
      token_status: 'pre-token',
      is_watchlist: watchlistSlugs.has(protocol.slug),
      age_days: valuation.age,
      implied_value_usd: valuation.implied,
      model: {
        category_multiple: multipleEntry.multiple,
        multiple_source: multipleEntry.source,
        category_samples: multipleEntry.sample_count,
        growth_pct: round4(valuation.growthPct),
        growth_multiplier: round4(valuation.growthMult),
        maturity_multiplier: round4(valuation.maturityMult),
        age_days: valuation.age,
      },
      farm_steps: farmSteps(protocol, valuation.age).map(stepText),
    };
  });

  return { board, model, categoryMultiples: calibration.list };
}

/** Format one farm step within the 20..600 character gate range. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Monitor official announcements before unwinding.`;
  return s;
}

const HIGH_GAS_CHAINS = new Set(['Ethereum']);
const BITCOIN_STYLE_CHAINS = new Set(['Bitcoin', 'Tron', 'Ripple', 'Cardano', 'Stacks']);

function gasProfile(chain: string): { tx: string; bridge: string; weekly: string } {
  if (HIGH_GAS_CHAINS.has(chain)) {
    return { tx: '$6-$14 mainnet gas', bridge: '$9-$16 bridge gas', weekly: '$4-$10/week gas' };
  }
  if (BITCOIN_STYLE_CHAINS.has(chain)) {
    return { tx: '$1.50-$4.00 network fee', bridge: '$3-$7 transfer fee', weekly: '$1.50-$3.00/week fee' };
  }
  return { tx: '$0.10-$0.80 L2/alt-L1 gas', bridge: '$1-$3 bridge fee', weekly: '$0.25-$1.00/week gas' };
}

function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 2_000_000_000) return 500;
  if (tvlUsd >= 500_000_000) return 250;
  if (tvlUsd >= 100_000_000) return 150;
  return 75;
}

function holdWindow(age: number | null): { days: number; weeks: string } {
  if (age === null || age < 180) return { days: 60, weeks: '8 weeks' };
  if (age < 365) return { days: 45, weeks: '6 weeks' };
  return { days: 30, weeks: '4 weeks' };
}

export type FarmTemplate = 'Dexs' | 'Lending' | 'Yield' | 'RWA' | 'Bridge' | 'Other';

/** Classify a protocol category into its farm-plan playbook template. */
export function farmTemplateFor(category: string | null): FarmTemplate {
  const c = (category ?? '').toLowerCase();
  if (c === 'dexs' || c.includes('dex') || c.includes('amm')) return 'Dexs';
  if (
    c.includes('lend') ||
    c.includes('cdp') ||
    c.includes('collateral') ||
    c.includes('stablecoin')
  ) {
    return 'Lending';
  }
  if (
    c.includes('yield') ||
    c.includes('stak') ||
    c.includes('curator') ||
    c.includes('allocator') ||
    c.includes('basis') ||
    c.includes('farm') ||
    c.includes('liquidity manager') ||
    c.includes('options') ||
    c.includes('index') ||
    c.includes('governance')
  ) {
    return 'Yield';
  }
  if (
    c.includes('rwa') ||
    c.includes('payment') ||
    c.includes('card') ||
    c.includes('insurance') ||
    c.includes('privacy') ||
    c.includes('btc') ||
    c.includes('cedefi')
  ) {
    return 'RWA';
  }
  if (c.includes('bridge') || c === 'chain') return 'Bridge';
  return 'Other';
}

/**
 * Generate 5-6 concrete, category-specific farm steps parameterized by category, chains, TVL,
 * momentum, and age. Never uses one generic list or special-cases protocol names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain1 = p.chains[0] ?? 'Ethereum';
  const chain2 = p.chains.length > 1 ? p.chains[1]! : null;
  const gas = gasProfile(chain1);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdWindow(age);
  const tpl = farmTemplateFor(p.category);
  const name = p.name;
  const momentumNote =
    p.change_7d !== null && p.change_7d >= 10
      ? 'favoring pools capturing current inflows'
      : 'sticking to deep blue-chip or stable pools to minimize volatility';

  const setupStep: FarmStep = {
    text: `Provision an isolated farming wallet on ${chain1} and fund it with $${capital} USDC plus a gas buffer before interacting with ${name}.`,
    cost: `$${capital} principal + ${gas.tx}`,
    time: '10 minutes',
  };

  const claimStep: FarmStep = {
    text: `After ${hold.days} days, verify accumulated points on ${name}'s official portal, record every TX hash in a log, and claim only via verified links.`,
    cost: `no claim fee beyond ${gas.tx}`,
    time: '10 minutes',
  };

  if (tpl === 'Dexs') {
    const swapAmt = Math.round(capital * 0.4);
    const lpAmt = capital - swapAmt;
    const steps: FarmStep[] = [
      setupStep,
      {
        text: `Execute 3-4 spot swaps totaling $${swapAmt} across ${name}'s highest-volume pairs on ${chain1} to establish onchain trader volume.`,
        cost: `~$${Math.max(1, Math.round(swapAmt * 0.003))} swap fees + ${gas.tx}`,
        time: '15 minutes',
      },
      {
        text: `Deposit $${lpAmt} into a core liquidity pool on ${name} (${chain1}), ${momentumNote}.`,
        cost: `$${lpAmt} locked LP capital + ${gas.tx}`,
        time: '10 minutes',
      },
      {
        text: chain2
          ? `Bridge $${Math.round(capital * 0.25)} to ${chain2} and execute a cross-chain swap or micro-LP deposit on ${name} to qualify on two chains.`
          : `Rebalance LP range or execute one qualifying swap per week on ${name} (${chain1}) to stay active across epochs.`,
        cost: chain2 ? `${gas.bridge} + ${gas.tx}` : gas.weekly,
        time: chain2 ? '15 minutes' : '10 minutes/week',
      },
      {
        text: `Hold active liquidity on ${name} for ${hold.days} days (${hold.weeks}) so points snapshots capture sustained TVL duration.`,
        cost: `$${lpAmt} remains deployed`,
        time: `${hold.days} days (${hold.weeks})`,
      },
      claimStep,
    ];
    return steps;
  }

  if (tpl === 'Lending') {
    const borrowAmt = Math.round(capital * 0.35);
    const steps: FarmStep[] = [
      setupStep,
      {
        text: `Supply $${capital} in USDC or blue-chip collateral to ${name}'s main lending market on ${chain1} and enable collateral mode.`,
        cost: `$${capital} supplied collateral + ${gas.tx}`,
        time: '10 minutes',
      },
      {
        text: `Borrow $${borrowAmt} against your ${name} collateral (under 40% LTV) and re-supply or hold stablecoins to earn dual supply-and-borrow weight.`,
        cost: `~$${Math.max(1, Math.round(borrowAmt * 0.01))} net borrow interest + ${gas.tx}`,
        time: '10 minutes',
      },
      {
        text: chain2
          ? `Open a secondary $${Math.round(capital * 0.25)} supply position on ${name}'s ${chain2} deployment while keeping primary LTV conservative.`
          : `Run a weekly health-factor check on ${name} (${chain1}) and cycle a $20 partial repay/borrow to refresh active-borrower timestamps.`,
        cost: chain2 ? `${gas.bridge} + ${gas.tx}` : gas.weekly,
        time: chain2 ? '15 minutes' : '10 minutes/week',
      },
      {
        text: `Keep the lending and borrow position open for at least ${hold.days} days (${hold.weeks}), then repay debt cleanly before withdrawing.`,
        cost: `$${capital} collateral held for duration`,
        time: `${hold.days} days (${hold.weeks})`,
      },
      claimStep,
    ];
    return steps;
  }

  if (tpl === 'Yield') {
    const topUp = Math.max(15, Math.round(capital * 0.1));
    const steps: FarmStep[] = [
      setupStep,
      {
        text: `Deposit $${capital} into ${name}'s flagship vault or staking pool on ${chain1} and confirm receipt shares in your wallet.`,
        cost: `$${capital} vault principal + ${gas.tx}`,
        time: '10 minutes',
      },
      {
        text: `Check whether ${name}'s receipt token on ${chain1} can be staked into a points multiplier module or gauge without extra leverage.`,
        cost: gas.tx,
        time: '10 minutes',
      },
      {
        text: chain2
          ? `Bridge $${Math.round(capital * 0.3)} to ${chain2} and allocate into a secondary ${name} vault so multiple chain snapshots record activity.`
          : `Add a $${topUp} top-up or harvest-and-restake transaction every 2 weeks on ${name} to refresh epoch eligibility.`,
        cost: chain2 ? `$${Math.round(capital * 0.3)} + ${gas.bridge}` : `$${topUp} top-up + ${gas.weekly}`,
        time: chain2 ? '15 minutes' : '10 minutes every 2 weeks',
      },
      {
        text: `Maintain vault share custody on ${name} for ${hold.days} days (${hold.weeks}) across consecutive reward epochs.`,
        cost: `$${capital} remains staked`,
        time: `${hold.days} days (${hold.weeks})`,
      },
      claimStep,
    ];
    return steps;
  }

  if (tpl === 'RWA') {
    const steps: FarmStep[] = [
      setupStep,
      {
        text: `Verify ${name}'s eligibility or allowlist status on ${chain1} (if permissioned RWA/BTC, complete verification before minting).`,
        cost: 'zero protocol fee for eligibility check',
        time: '15 minutes',
      },
      {
        text: `Mint or acquire $${capital} of ${name}'s primary yield, BTC-backed, or RWA token on ${chain1} via its native mint or deepest pool.`,
        cost: `$${capital} principal + ${gas.tx}`,
        time: '15 minutes',
      },
      {
        text: chain2
          ? `Transfer a $${Math.round(capital * 0.25)} tranche of ${name}'s asset to ${chain2} to qualify for multi-chain settlement snapshots.`
          : `Hold the minted ${name} asset in self-custody or a whitelisted collateral pool and verify yield accrual bi-weekly on ${chain1}.`,
        cost: chain2 ? `${gas.bridge}` : gas.weekly,
        time: chain2 ? '10 minutes' : '10 minutes every 2 weeks',
      },
      {
        text: `Keep the RWA/yield balance unbroken for ${hold.days} days (${hold.weeks}) to clear minimum holding-period thresholds.`,
        cost: `$${capital} stays settled`,
        time: `${hold.days} days (${hold.weeks})`,
      },
      claimStep,
    ];
    return steps;
  }

  if (tpl === 'Bridge') {
    const dest = chain2 ?? (chain1 === 'Ethereum' ? 'Arbitrum' : 'Ethereum');
    const roundTrip = Math.max(25, Math.round(capital * 0.25));
    const steps: FarmStep[] = [
      {
        text: `Pre-fund a dedicated wallet with gas tokens on both ${chain1} and ${dest} plus $${capital} USDC for bridging through ${name}.`,
        cost: `$${capital} USDC + ${gas.bridge}`,
        time: '10 minutes',
      },
      {
        text: `Bridge $${capital} from ${chain1} to ${dest} using ${name} and confirm finality on the destination explorer.`,
        cost: `~$${Math.max(1, Math.round(capital * 0.002))} bridge fee + ${gas.bridge}`,
        time: '15 minutes',
      },
      {
        text: `Hold $${Math.round(capital * 0.5)} in an active ${dest} ecosystem app for at least 7 days instead of immediately bridging 100% back.`,
        cost: `$${Math.round(capital * 0.5)} parked on ${dest}`,
        time: '7 days minimum dwell',
      },
      {
        text: `Execute one $${roundTrip} return or cross-route bridge transfer per week via ${name} to build distinct active-week streaks.`,
        cost: `${gas.bridge} per transfer`,
        time: '10 minutes/week',
      },
      {
        text: `Sustain bridge cadence across ${hold.days} days (${hold.weeks}) and archive source/destination TX hashes before claiming.`,
        cost: `no ongoing capital lock beyond transfers`,
        time: `${hold.days} days (${hold.weeks})`,
      },
    ];
    return steps;
  }

  // 'Other': Derivatives, Perps, Prediction Markets, CEX, OTC
  const marginAmt = capital;
  const steps: FarmStep[] = [
    setupStep,
    {
      text: `Deposit $${marginAmt} USDC as margin or trading balance into ${name}${p.category === 'CEX' ? ' (sub-account or onchain vault)' : ` on ${chain1}`}.`,
      cost: `$${marginAmt} margin + ${gas.tx}`,
      time: '10 minutes',
    },
    {
      text: `Execute 2-3 conservative maker/limit or delta-neutral positions sized at $${marginAmt} notional (1x-2x leverage) on ${name}.`,
      cost: `~$${Math.max(1, Math.round(marginAmt * 0.002))} trading fees + ${gas.tx}`,
      time: '15 minutes',
    },
    {
      text: chain2
        ? `Route a secondary $${Math.round(capital * 0.3)} deposit from ${chain2} into ${name} and maintain weekly open-interest or market activity.`
        : `Place one qualifying trade or position adjustment each week on ${name} to accumulate consecutive volume epochs.`,
      cost: chain2 ? `${gas.bridge} + ${gas.weekly}` : gas.weekly,
      time: '10 minutes/week',
    },
    {
      text: `Keep active margin/trading cadence on ${name} for ${hold.days} days (${hold.weeks}), then close hedges cleanly before claiming.`,
      cost: `$${marginAmt} active margin`,
      time: `${hold.days} days (${hold.weeks})`,
    },
    claimStep,
  ];
  return steps;
}

/** All live-token and excluded protocols, labelled by exclusion reason and never mixed into pre-token ranks. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  const rows: LiveRow[] = [];
  for (const p of snapshot.protocols) {
    const reason = exclusionReason(p);
    if (reason === null) continue;
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      symbol: p.symbol,
      exclusion_reason: reason,
    });
  }
  return rows.sort((a, b) => {
    const am = a.mcap_usd !== null ? 0 : 1;
    const bm = b.mcap_usd !== null ? 0 : 1;
    if (am !== bm) return am - bm;
    const mcapDiff = (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0);
    if (mcapDiff !== 0) return mcapDiff;
    const tvlDiff = b.tvl_usd - a.tvl_usd;
    if (tvlDiff !== 0) return tvlDiff;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
}

/** Compact row representation written to data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    is_watchlist: row.is_watchlist,
    category_multiple: row.model.category_multiple,
    multiple_source: row.model.multiple_source,
    category_samples: row.model.category_samples,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Build both board.json rows and the complete dashboard payload. */
export function buildRadar(
  snapshot: Snapshot,
  overrides: Partial<Omit<ModelConstants, 'global_multiple'>> = {},
): { board: BoardRow[]; radar: RadarData } {
  const { board, model, categoryMultiples } = buildBoard(snapshot, overrides);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !r.is_watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    category_multiples: categoryMultiples,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** Parse and validate snapshot.json. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (
      typeof p.slug !== 'string' ||
      typeof p.name !== 'string' ||
      typeof p.tvl_usd !== 'number' ||
      !Number.isFinite(p.tvl_usd)
    ) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Gate checks: rankable eligibility, minimum row count, watchlist coverage, 1..N ranks, descending values, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board has ${board.length} rows, expected 100..4000`;
  }
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const expectedRankable = snapshot.protocols.filter(isRankable).length;
  if (board.length !== expectedRankable) {
    return `board has ${board.length} rows, expected all ${expectedRankable} rankable pre-token protocols`;
  }
  const slugs = new Set<string>();
  for (const r of board) {
    if (slugs.has(r.slug)) return `duplicate slug ${r.slug} on the board`;
    slugs.add(r.slug);
    const proto = bySlug.get(r.slug);
    if (!proto) return `${r.slug} is not in snapshot.protocols`;
    const reason = exclusionReason(proto);
    if (reason !== null) {
      return `${r.slug} fails the exclusion rule (${reason}) and must not be ranked`;
    }
  }
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
  }
  return null;
}

/** Serialize dashboard data to a single static window script (no network fetch). */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
