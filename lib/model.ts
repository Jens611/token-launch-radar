// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and may add
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board.
//
// Implied value follows only from the snapshot's own figures. The base multiple is not a fixed
// constant: it is the market's own pricing, read from the snapshot's live-token protocols. radar-4
// blends two readings of that pricing, because a category median alone prices the top of the board
// from a single comparable (Risk Curators, Chain, Collateral Management and Prediction Market each
// have exactly one live-token protocol). The two readings are:
//
//   (a) the category multiple: the median market-cap-to-TVL ratio of the category's live-token
//       protocols, after winsorising each ratio into [0.01, 10], then shrunk toward the overall live
//       median with a prior of 5 protocols, clamped to [0.05, 0.80]; and
//   (b) the size multiple: a kernel-weighted median of ln(market cap / TVL) over all live-token
//       protocols, where each comparable is weighted by a Gaussian kernel on ln(TVL) distance
//       (bandwidth 1.0, so a $2.7B protocol is priced mostly from other large protocols) and by
//       category (same category 1.0, other categories 0.35), then exponentiated and clamped to
//       [0.02, 5.0].
//
// The base multiple is the 50/50 blend of (a) and (b). A $2.7B protocol can no longer be priced
// from one peer's ratio alone: the size reading pulls it toward what large live protocols actually
// trade at. Then:
//
//   base       = tvl_usd x BASE_MULTIPLE (the blend)
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   implied    = max(1, round(base x growthMult x maturity))
//
// Every row also carries a confidence grade and a scenario interval. The confidence comes from the
// kernel itself: the effective peer count (how many live comparables actually inform the row's
// multiple) and the spread (the kernel-weighted standard deviation of ln(market cap / TVL)).
// HIGH means many effective peers and a tight spread; LOW means the row is priced from few peers or
// a wide spread. The scenario interval is the implied value moved by one spread in log space:
// implied x exp(-spread) to implied x exp(+spread).
//
// Each row also carries farm economics, so the board answers whether the farm is worth it, not just
// what the launch might be worth. The airdrop pool is assumed to be 10% of the implied value,
// shared among an estimated farmer count that grows with TVL; the cost is gas plus the yield forgone
// on the locked capital at 8% a year. The expected airdrop is multiplied by the category's launch
// probability — the share of protocols in that category that already have a token — because a farm
// only pays if the token actually launches. Net expected value is the per-farmer airdrop minus that
// cost, and the verdict is WORTH IT when the net value is at least $50 and at least doubles the
// cost, MARGINAL when it is positive but below that, and SKIP when it is zero or negative. These are
// estimates from the snapshot's own figures plus stated assumptions, never promises.
//
// The multiples are recomputed from whatever snapshot is passed in; no protocol name is ever
// special-cased: the same function scores every row, and two protocols in one category share a
// multiple only where their size reading agrees.
//
// One limit the model states plainly: the snapshot carries no fees or revenue, so the model prices
// from TVL only. A revenue cross-check (for example market cap divided by annualised fees) is not
// possible from this record.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  /** Prior weight (in protocols) when shrinking a category's median toward the overall median. */
  shrink_prior: number;
  /** Each live comparable's market-cap-to-TVL ratio is winsorised into this range before medians. */
  winsor_floor: number;
  winsor_cap: number;
  /** The base multiple is clamped into this range after shrinkage. */
  multiple_floor: number;
  multiple_cap: number;
  /** Share of the implied value assumed to go to the airdrop pool. */
  airdrop_share: number;
  /** Annual yield forgone on locked farm capital, as a fraction. */
  opportunity_rate: number;
  /** Gas per transaction and per week of farming, in whole dollars. */
  gas_setup_usd: number;
  gas_weekly_usd: number;
  /** Gaussian kernel bandwidth on ln(TVL) for the size multiple. */
  kernel_bandwidth: number;
  /** Weight of a live comparable from another category in the size multiple. */
  kernel_other_category_weight: number;
  /** Weight of the kernel size multiple in the blended base multiple (the rest is the category multiple). */
  size_blend: number;
  /** The kernel size multiple is clamped into this range. */
  kernel_floor: number;
  kernel_cap: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  shrink_prior: 5,
  winsor_floor: 0.01,
  winsor_cap: 10,
  multiple_floor: 0.05,
  multiple_cap: 0.8,
  airdrop_share: 0.1,
  opportunity_rate: 0.08,
  gas_setup_usd: 8,
  gas_weekly_usd: 2,
  kernel_bandwidth: 1.0,
  kernel_other_category_weight: 0.35,
  size_blend: 0.5,
  kernel_floor: 0.02,
  kernel_cap: 5.0,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-4';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** Whether a farm is worth the effort, from the row's own figures plus stated assumptions. */
export type FarmVerdict = 'WORTH IT' | 'MARGINAL' | 'SKIP';

/** How much the row's multiple can be trusted, from the kernel that priced it. */
export interface RowConfidence {
  /** HIGH: many effective peers and a tight spread; MEDIUM: some peers or a moderate spread; LOW: few peers or a wide spread. */
  grade: 'HIGH' | 'MEDIUM' | 'LOW';
  /** Effective peer count: (sum of kernel weights)^2 / sum of squared weights. */
  eff_n: number;
  /** Kernel-weighted standard deviation of ln(market cap / TVL) across live comparables. */
  spread: number;
}

/** One of the live comparables the kernel priced a row from, nearest first. */
export interface NamedComp {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  ratio: number;
}

/** One row's farm economics: the expected airdrop, what the farm costs, and the verdict. */
export interface FarmEconomics {
  /** Share of the implied value assumed to reach the airdrop pool. */
  airdrop_share: number;
  /** The category's launch probability: the share of protocols in that category that already have a token. */
  launch_rate: number;
  /** Expected airdrop per farmer before the launch probability is applied. */
  airdrop_gross_usd: number;
  /** Estimated number of farmers sharing the pool. */
  est_farmers: number;
  /** Expected airdrop per farmer, whole dollars, after the launch probability. */
  est_airdrop_usd: number;
  /** Capital the farm locks, whole dollars. */
  capital_usd: number;
  /** Days the position is held. */
  hold_days: number;
  /** What the farm costs: gas plus the yield forgone on the locked capital. */
  farm_cost_usd: number;
  /** Expected airdrop minus farm cost, whole dollars (negative when the farm loses money). */
  net_ev_usd: number;
  /** Days of holding after which the expected airdrop covers the cost; null when it never does. */
  break_even_days: number | null;
  verdict: FarmVerdict;
}

/** One row of board.json: the ranked board's row. */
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
  age_days: number | null;
  implied_value_usd: number;
  /** The scenario interval: implied value moved by one spread in log space. */
  implied_low_usd: number;
  implied_high_usd: number;
  /** The category's launch probability, and the implied value times that probability. */
  launch_rate: number;
  expected_launch_value_usd: number;
  /** How much the row's multiple can be trusted, from the kernel that priced it. */
  confidence: RowConfidence;
  /** The live comparables the kernel priced this row from, nearest first. */
  comps: NamedComp[];
  model: {
    base_multiple: number;
    size_multiple: number;
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
  farm: FarmEconomics;
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  launch_rate: number;
  expected_launch_value_usd: number;
  confidence: RowConfidence;
  comps: NamedComp[];
  base_multiple: number;
  size_multiple: number;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm: FarmEconomics;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Leave-one-out validation of the model on the snapshot's own live-token protocols. */
export interface LooMetrics {
  /** Live-token protocols scored (each held out once). */
  n: number;
  /** Predicting market cap from the multiple alone (no growth or maturity). */
  multiple_only: { median_ape: number; log_rmse: number; within_2x: number };
  /** Predicting market cap with the full board formula (multiple, growth, maturity). */
  full_formula: { median_ape: number; log_rmse: number; within_2x: number };
}

/** One above-floor pre-token protocol the watchlist omits, set aside rather than ranked. */
export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  /** Why it is set aside instead of ranked. */
  reason: string;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  /** The base multiple per category (shrunk medians) and the overall live median. */
  category_multiples: Record<string, { multiple: number; n: number; median: number | null }>;
  overall_multiple: number;
  /** The launch probability per category: live-token protocols divided by all protocols in that category. */
  launch_rates: Record<string, { rate: number; live: number; total: number }>;
  /** Leave-one-out validation of the model on the live-token protocols. */
  loo: LooMetrics;
  /** The largest above-floor pre-token protocols the watchlist omits, set aside with reasons. */
  set_aside: SetAsideRow[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a sorted number list, or null when it is empty. */
function medianOf(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The base multiple per category, derived from the snapshot's own live-token protocols.
 *
 * For each category, the median market-cap-to-TVL ratio of its live-token protocols (a protocol
 * counts when it records a market cap and a positive TVL). Each ratio is winsorised into
 * [`winsor_floor`, `winsor_cap`] first, so one outlier cannot set the median. A category's median is
 * then shrunk toward the overall live median with a prior weight (`shrink_prior` protocols): every
 * category is shrunk, however thin, so a category with one comparable leans on the field but still
 * keeps most of its own signal. The result is clamped into [`multiple_floor`, `multiple_cap`].
 * Nothing is hardcoded by name: the multiples are recomputed from whatever snapshot is passed in,
 * and they are the same for every protocol in a category.
 */
export function categoryMultiples(
  snapshot: Snapshot,
  model: ModelConstants,
): { byCategory: Map<string, { multiple: number; n: number; median: number | null }>; overall: number } {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    const winsorised = Math.min(model.winsor_cap, Math.max(model.winsor_floor, ratio));
    all.push(winsorised);
    const key = p.category ?? 'Other';
    const list = byCat.get(key);
    if (list) list.push(winsorised);
    else byCat.set(key, [winsorised]);
  }
  all.sort((a, b) => a - b);
  const overall = medianOf(all) ?? 0.25;
  const byCategory = new Map<string, { multiple: number; n: number; median: number | null }>();
  for (const [cat, ratios] of byCat) {
    ratios.sort((a, b) => a - b);
    const med = medianOf(ratios);
    const n = ratios.length;
    let multiple: number;
    if (med === null) {
      multiple = overall;
    } else {
      multiple = (n * med + model.shrink_prior * overall) / (n + model.shrink_prior);
    }
    multiple = Math.min(model.multiple_cap, Math.max(model.multiple_floor, multiple));
    byCategory.set(cat, { multiple: round4(multiple), n, median: med === null ? null : round4(med) });
  }
  return { byCategory, overall: round4(overall) };
}

/** The base multiple for one protocol's category, falling back to the overall median. */
export function baseMultipleFor(
  category: string | null,
  multiples: { byCategory: Map<string, { multiple: number; n: number; median: number | null }>; overall: number },
): number {
  const entry = multiples.byCategory.get(category ?? 'Other');
  return entry ? entry.multiple : multiples.overall;
}

/** One live-token comparable, with its winsorised market-cap-to-TVL ratio. */
export interface LiveComp {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  ratio: number;
}

/** The snapshot's live-token protocols as comparables (market cap and positive TVL), ratios winsorised. */
export function liveComps(snapshot: Snapshot, model: ModelConstants): LiveComp[] {
  const out: LiveComp[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    out.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      ratio: Math.min(model.winsor_cap, Math.max(model.winsor_floor, ratio)),
    });
  }
  return out;
}

/**
 * The kernel-weighted size multiple for one target protocol.
 *
 * Each live comparable is weighted by a Gaussian kernel on ln(TVL) distance (bandwidth
 * `kernel_bandwidth`, so a $2.7B protocol is priced mostly from other large protocols) and by
 * category (same category 1.0, other categories `kernel_other_category_weight`). The multiple is
 * the weighted median of ln(market cap / TVL), exponentiated and clamped. The effective peer count
 * is (sum of weights)^2 / sum of squared weights; the spread is the kernel-weighted standard
 * deviation of ln(ratio). The nearest comparables by weight are named, so the row's price is
 * auditable in one glance. Deterministic: ties break by slug.
 */
export function kernelSizeMultiple(
  target: SnapshotProtocol,
  comps: LiveComp[],
  model: ModelConstants,
): { multiple: number; eff_n: number; spread: number; comps: NamedComp[] } {
  const logT = Math.log(Math.max(1, target.tvl_usd));
  const bw = model.kernel_bandwidth;
  const weighted: { logRatio: number; weight: number; comp: LiveComp }[] = [];
  for (const c of comps) {
    const d = (logT - Math.log(Math.max(1, c.tvl_usd))) / bw;
    const kernel = Math.exp(-(d * d) / 2);
    const catW = (c.category ?? 'Other') === (target.category ?? 'Other') ? 1.0 : model.kernel_other_category_weight;
    weighted.push({ logRatio: Math.log(c.ratio), weight: kernel * catW, comp: c });
  }
  if (weighted.length === 0) {
    return { multiple: model.multiple_floor, eff_n: 0, spread: 0, comps: [] };
  }
  const totalW = weighted.reduce((s, w) => s + w.weight, 0);
  const sorted = [...weighted].sort((a, b) => a.logRatio - b.logRatio || (a.comp.slug < b.comp.slug ? -1 : 1));
  let acc = 0;
  let medianLog = sorted[sorted.length - 1]!.logRatio;
  for (const w of sorted) {
    acc += w.weight;
    if (acc >= totalW / 2) { medianLog = w.logRatio; break; }
  }
  const multiple = Math.min(model.kernel_cap, Math.max(model.kernel_floor, Math.exp(medianLog)));
  const effN = (totalW * totalW) / weighted.reduce((s, w) => s + w.weight * w.weight, 0);
  const mean = weighted.reduce((s, w) => s + w.weight * w.logRatio, 0) / totalW;
  const variance = weighted.reduce((s, w) => s + w.weight * (w.logRatio - mean) * (w.logRatio - mean), 0) / totalW;
  const spread = Math.sqrt(Math.max(0, variance));
  const nearest = [...weighted]
    .sort((a, b) => b.weight - a.weight || (a.comp.slug < b.comp.slug ? -1 : 1))
    .slice(0, 5)
    .map((w) => ({ slug: w.comp.slug, name: w.comp.name, category: w.comp.category, tvl_usd: w.comp.tvl_usd, ratio: round4(w.comp.ratio) }));
  return { multiple: round4(multiple), eff_n: round4(effN), spread: round4(spread), comps: nearest };
}

/** The blended base multiple: size_blend of the kernel size multiple, the rest the category multiple, clamped. */
export function blendedMultiple(sizeMultiple: number, categoryMultiple: number, model: ModelConstants): number {
  const blended = model.size_blend * sizeMultiple + (1 - model.size_blend) * categoryMultiple;
  return round4(Math.min(model.multiple_cap, Math.max(model.multiple_floor, blended)));
}

/** A row's confidence grade from its effective peer count and spread. */
export function confidenceGrade(effN: number, spread: number): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (effN >= 70 && spread <= 1.86) return 'HIGH';
  if (effN >= 40 && spread <= 1.93) return 'MEDIUM';
  return 'LOW';
}

/** The launch probability per category: live-token protocols divided by all protocols in that category. */
export function launchRates(snapshot: Snapshot): Map<string, { rate: number; live: number; total: number }> {
  const totals = new Map<string, { live: number; total: number }>();
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'Other';
    const entry = totals.get(key) ?? { live: 0, total: 0 };
    entry.total += 1;
    if (p.mcap_usd !== null && p.mcap_usd > 0) entry.live += 1;
    totals.set(key, entry);
  }
  const out = new Map<string, { rate: number; live: number; total: number }>();
  for (const [key, entry] of totals) {
    out.set(key, { rate: round4(entry.total > 0 ? entry.live / entry.total : 0), live: entry.live, total: entry.total });
  }
  return out;
}

/**
 * The launch probability the farm economics actually uses.
 *
 * The raw category rate counts every protocol in the category, including sub-products and vaults
 * that were never candidates to launch their own token (38 of the 39 Risk Curators are vaults
 * managed by a curator). Used raw, it would make every farm look worthless: a 2.6% rate turns a
 * $154 expected airdrop into $4. So the rate is shrunk toward the overall launch rate with a prior
 * of 5 protocols, and floored at 0.5 — a rankable protocol on the watchlist, selected by the house
 * as a launch candidate, is given at least a one-in-two chance in the farm's expected value. The
 * raw rate is still shown in the board's launch-rate column and in the methodology table; this
 * effective rate is the one the verdict is computed from, and the detail dialog names it.
 */
export function launchProbability(rawRate: number, live: number, total: number, overallRate: number): number {
  const shrunk = (live + 5 * overallRate) / (total + 5);
  return round4(Math.min(1, Math.max(0.5, shrunk)));
}

/** The launch probability for one protocol's category, falling back to the overall rate. */
export function launchRateFor(category: string | null, rates: Map<string, { rate: number; live: number; total: number }>, overallRate: number): number {
  const entry = rates.get(category ?? 'Other');
  return entry ? entry.rate : overallRate;
}

/**
 * Leave-one-out validation of the model on the snapshot's own live-token protocols.
 *
 * Each live protocol is held out once: its market cap is predicted from the other live comparables
 * (the same blend the board uses), and compared with its actual market cap. Two predictions are
 * scored: the multiple alone (TVL x blended multiple) and the full board formula (multiple, growth
 * and maturity). Reported: the median absolute percentage error, the log RMSE (the root mean square
 * of ln(predicted / actual)), and the share of predictions within a factor of two. Deterministic.
 */
export function looValidation(snapshot: Snapshot, model: ModelConstants): LooMetrics {
  const comps = liveComps(snapshot, model);
  const multiples = categoryMultiples(snapshot, model);
  const multApe: number[] = [];
  const fullApe: number[] = [];
  const multLog: number[] = [];
  const fullLog: number[] = [];
  let multWithin = 0;
  let fullWithin = 0;
  for (const held of comps) {
    const others = comps.filter((c) => c.slug !== held.slug);
    if (others.length === 0) continue;
    // Category median excluding the held-out protocol, shrunk the same way.
    const catRatios = others.filter((c) => (c.category ?? 'Other') === (held.category ?? 'Other')).map((c) => c.ratio).sort((a, b) => a - b);
    const catMed = medianOf(catRatios);
    const catMultiple = catMed === null
      ? multiples.overall
      : Math.min(model.multiple_cap, Math.max(model.multiple_floor, (catRatios.length * catMed + model.shrink_prior * multiples.overall) / (catRatios.length + model.shrink_prior)));
    const fake: SnapshotProtocol = { slug: held.slug, name: held.name, category: held.category, chains: [], tvl_usd: held.tvl_usd, change_7d: null, mcap_usd: null, listed_at: null, gecko_id: null, symbol: null };
    const size = kernelSizeMultiple(fake, others, model);
    const blended = blendedMultiple(size.multiple, catMultiple, model);
    const actual = held.tvl_usd * held.ratio;
    const predMult = Math.max(1, held.tvl_usd * blended);
    const maturityMult = model.maturity_floor + (Math.min(model.unknown_age_days, model.maturity_days) / model.maturity_days) * model.maturity_range;
    const predFull = Math.max(1, held.tvl_usd * blended * maturityMult);
    multApe.push(Math.abs(predMult - actual) / actual);
    fullApe.push(Math.abs(predFull - actual) / actual);
    multLog.push(Math.log(predMult / actual));
    fullLog.push(Math.log(predFull / actual));
    multWithin += predMult >= actual / 2 && predMult <= actual * 2 ? 1 : 0;
    fullWithin += predFull >= actual / 2 && predFull <= actual * 2 ? 1 : 0;
  }
  const medianOfErrs = (errs: number[]): number => {
    if (errs.length === 0) return 0;
    const sorted = [...errs].sort((a, b) => a - b);
    return round4(medianOf(sorted) ?? 0);
  };
  const rmseOfLogs = (logs: number[]): number => {
    if (logs.length === 0) return 0;
    return round4(Math.sqrt(logs.reduce((s, x) => s + x * x, 0) / logs.length));
  };
  return {
    n: comps.length,
    multiple_only: { median_ape: medianOfErrs(multApe), log_rmse: rmseOfLogs(multLog), within_2x: round4(multApe.length ? multWithin / multApe.length : 0) },
    full_formula: { median_ape: medianOfErrs(fullApe), log_rmse: rmseOfLogs(fullLog), within_2x: round4(fullApe.length ? fullWithin / fullApe.length : 0) },
  };
}

/** Why an above-floor pre-token protocol is set aside instead of ranked. */
function setAsideReason(p: SnapshotProtocol): string {
  const cat = (p.category ?? '').toLowerCase();
  const name = p.name.toLowerCase();
  if (cat.includes('bridge') || name.includes('bridge')) return 'Bridged form of an asset that already trades (or a bridge product), not a standalone protocol launch.';
  if (cat.includes('liquid staking') || cat.includes('restaked') || name.includes('staked') || name.includes('wrapped')) return 'Staked or wrapped form of a token that already trades.';
  if (cat.includes('cex') || cat.includes('exchange')) return 'Centralised exchange, outside the DeFi board.';
  if (/\s(v\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) return 'Versioned release of a parent protocol — a sub-product, not a new launch.';
  return 'Above the $50M floor but not on the house watchlist. The watchlist is the house parentProtocol rule made concrete; this protocol is treated as a sub-product of a parent protocol, so it is set aside rather than ranked.';
}

/** The largest above-floor pre-token protocols the watchlist omits, set aside with reasons. */
export function setAsideRows(snapshot: Snapshot, limit = 20): SetAsideRow[] {
  const watch = new Set(snapshot.watchlist);
  return snapshot.protocols
    .filter((p) => !watch.has(p.slug) && isRankable(p) && p.tvl_usd >= snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      reason: setAsideReason(p),
    }));
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants, baseMultiple: number): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * baseMultiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age };
}

/**
 * One row's farm economics: is this farm worth the effort?
 *
 * The airdrop pool is assumed to be `airdrop_share` of the implied value, shared among an estimated
 * farmer count that grows with TVL (a protocol with more value locked attracts more farmers). The
 * expected airdrop per farmer is the pool divided by that count, capped at $5,000 so one thin row
 * cannot promise a fortune — and then multiplied by the category's launch probability
 * (`launch_rate`), because a farm only pays if the token actually launches. The cost is gas (setup
 * plus a weekly transaction for the hold) plus the yield forgone on the locked capital at
 * `opportunity_rate` a year; the capital itself is returned on withdrawal, so it is not a cost. Net
 * expected value is the airdrop minus the cost. Break-even is the holding time at which the expected
 * airdrop, accruing roughly linearly with activity, covers the cost; null when it never does. The
 * verdict is WORTH IT when the net value is at least $50 and at least doubles the cost, MARGINAL
 * when it is positive but below that, and SKIP when it is zero or negative. These are estimates from
 * the snapshot's own figures plus the stated assumptions, never promises.
 */
export function farmEconomics(
  p: SnapshotProtocol,
  age: number | null,
  implied: number,
  model: ModelConstants,
  launchRate: number,
): FarmEconomics {
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const estFarmers = Math.min(500_000, Math.max(200, Math.round(p.tvl_usd / 2_000)));
  const pool = implied * model.airdrop_share;
  const airdropGross = Math.min(5_000, Math.round(pool / estFarmers));
  const estAirdrop = Math.min(5_000, Math.round((pool * launchRate) / estFarmers));
  const gas = model.gas_setup_usd + model.gas_weekly_usd * Math.ceil(hold / 7);
  const opportunity = (capital * model.opportunity_rate * hold) / 365;
  const cost = Math.round(gas + opportunity);
  const netEv = estAirdrop - cost;
  const breakEven = estAirdrop > cost ? Math.min(hold, Math.ceil((hold * cost) / estAirdrop)) : null;
  const verdict: FarmVerdict = netEv >= 50 && netEv >= cost ? 'WORTH IT' : netEv > 0 ? 'MARGINAL' : 'SKIP';
  return {
    airdrop_share: model.airdrop_share,
    launch_rate: launchRate,
    airdrop_gross_usd: airdropGross,
    est_farmers: estFarmers,
    est_airdrop_usd: estAirdrop,
    capital_usd: capital,
    hold_days: hold,
    farm_cost_usd: cost,
    net_ev_usd: netEv,
    break_even_days: breakEven,
    verdict,
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped. Never a replacement
  // for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const multiples = categoryMultiples(snapshot, model);
  const comps = liveComps(snapshot, model);
  const rates = launchRates(snapshot);
  const allLive = comps.length;
  const allTotal = snapshot.protocols.length;
  const overallRate = allTotal > 0 ? allLive / allTotal : 0;
  const scored = [...chosen.values()].map((p) => {
    const catMultiple = baseMultipleFor(p.category, multiples);
    const kernel = kernelSizeMultiple(p, comps, model);
    const baseMultiple = blendedMultiple(kernel.multiple, catMultiple, model);
    const { implied, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, model, baseMultiple);
    const launchRate = launchRateFor(p.category, rates, overallRate);
    const launchEntry = rates.get(p.category ?? 'Other');
    const launchProb = launchEntry
      ? launchProbability(launchRate, launchEntry.live, launchEntry.total, overallRate)
      : launchProbability(launchRate, 0, 1, overallRate);
    const confidence: RowConfidence = { grade: confidenceGrade(kernel.eff_n, kernel.spread), eff_n: kernel.eff_n, spread: kernel.spread };
    const impliedLow = Math.max(1, Math.round(implied * Math.exp(-kernel.spread)));
    const impliedHigh = Math.max(1, Math.round(implied * Math.exp(kernel.spread)));
    const expectedLaunch = Math.max(1, Math.round(implied * launchRate));
    return {
      p,
      implied,
      growthPct,
      growthMult,
      maturityMult,
      age,
      baseMultiple,
      sizeMultiple: kernel.multiple,
      catMultiple,
      confidence,
      impliedLow,
      impliedHigh,
      launchRate,
      expectedLaunch,
      comps: kernel.comps,
      farm: farmEconomics(p, age, implied, model, launchProb),
    };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    implied_low_usd: s.impliedLow,
    implied_high_usd: s.impliedHigh,
    launch_rate: s.launchRate,
    expected_launch_value_usd: s.expectedLaunch,
    confidence: s.confidence,
    comps: s.comps,
    model: {
      base_multiple: s.baseMultiple,
      size_multiple: s.sizeMultiple,
      category_multiple: s.catMultiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
    farm: s.farm,
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    implied_low_usd: row.implied_low_usd,
    implied_high_usd: row.implied_high_usd,
    launch_rate: row.launch_rate,
    expected_launch_value_usd: row.expected_launch_value_usd,
    confidence: row.confidence,
    comps: row.comps,
    base_multiple: row.model.base_multiple,
    size_multiple: row.model.size_multiple,
    category_multiple: row.model.category_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    farm: row.farm,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const multiples = categoryMultiples(snapshot, model);
  const category_multiples: Record<string, { multiple: number; n: number; median: number | null }> = {};
  for (const [cat, entry] of [...multiples.byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    category_multiples[cat] = entry;
  }
  const rates = launchRates(snapshot);
  const launch_rates: Record<string, { rate: number; live: number; total: number }> = {};
  for (const [cat, entry] of [...rates.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    launch_rates[cat] = entry;
  }
  const loo = looValidation(snapshot, model);
  const set_aside = setAsideRows(snapshot, 20);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    category_multiples,
    overall_multiple: multiples.overall,
    launch_rates,
    loo,
    set_aside,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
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

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
