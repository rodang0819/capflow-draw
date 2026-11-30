export type AlgorithmName = "cap-flow-v1" | "simple" | "sequential" | "max-flow-repeat";
export type WeightMode = "equal" | "tickets" | "selected_count";
export type ItemOrderMode = "listed" | "seeded_shuffle";
export type FallbackMode = "none" | "open_all";

export const RECEIPT_SCHEMA: "capflow-draw-receipt-v1";

export const ALGORITHMS: Readonly<{
  CAP_FLOW: "cap-flow-v1";
  SIMPLE: "simple";
  SEQUENTIAL: "sequential";
  MAX_FLOW_REPEAT: "max-flow-repeat";
}>;

export const SUPPORTED_ALGORITHMS: readonly AlgorithmName[];
export const WEIGHT_MODES: readonly WeightMode[];
export const ITEM_ORDER_MODES: readonly ItemOrderMode[];
export const FALLBACK_MODES: readonly FallbackMode[];

export interface DrawItemInput {
  id: string;
  name?: string;
  qty: number;
}

export interface DrawParticipantInput {
  name: string;
  itemIds?: string[];
  weight?: number;
}

export interface DrawOptionsInput {
  algorithm?: AlgorithmName;
  maxWins?: number;
  maxWinsPerItem?: number;
  allowRepeatWin?: boolean;
  excludeAfterWin?: boolean;
  weightMode?: WeightMode;
  itemOrderMode?: ItemOrderMode;
  fallbackMode?: FallbackMode;
  winnerCount?: number;
}

export interface DrawInput {
  items?: DrawItemInput[];
  participants: DrawParticipantInput[];
  options?: DrawOptionsInput;
}

export interface NormalizedDrawItem {
  id: string;
  name: string;
  qty: number;
}

export interface NormalizedParticipant {
  name: string;
  itemIds: string[];
  weight: number;
}

export interface NormalizedDrawInput {
  items: NormalizedDrawItem[];
  participants: NormalizedParticipant[];
  options: Record<string, unknown> & { algorithm: AlgorithmName };
}

export interface DrawRecord {
  status: "assigned" | "unassigned";
  itemId: string;
  itemName: string;
  slot: number;
  winner: string | null;
  weight: number;
  candidateCount: number;
  totalWeight: number;
  random: number | null;
  reason: string;
}

export interface AdjustmentMeta {
  kind: "operator-edited";
  editNo: number;
  finalizedAt: string;
}

export interface DrawReceipt {
  schema: "capflow-draw-receipt-v1";
  algorithm: AlgorithmName;
  seed: string;
  inputHash: string;
  resultHash: string;
  input: NormalizedDrawInput;
  records: DrawRecord[];
  adjustment?: AdjustmentMeta;
}

export interface MinimumCutDiagnostic {
  items: string[];
  itemIds: string[];
  totalCapLimited: string[];
  pairCapLimited: string[];
  demand: number;
  capacity: number;
  totalCapCapacity: number;
  pairCapCapacity: number;
}

export interface PreflightResult {
  feasible: boolean;
  neededSlots: number;
  maxAssignableSlots: number;
  message: string | null;
  cut: MinimumCutDiagnostic | null;
}

export interface VerificationResult {
  ok: boolean;
  algorithm: AlgorithmName | null;
  edited: boolean;
  seedReplay: boolean;
  inputHashMatch: boolean;
  resultHashMatch: boolean;
  recordsMatch: boolean;
  reasons: string[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

export interface AdjustOutcome {
  ok: boolean;
  changed: boolean;
  validation: ValidationResult;
  receipt: DrawReceipt | null;
}

export interface RuleProfile {
  algorithm: AlgorithmName;
  totalCap: number;
  pairCap: number;
  openAll: boolean;
  requireComplete: boolean;
}

export interface MaskOptions {
  mask?: string;
}

export function normalizeInput(raw: DrawInput): NormalizedDrawInput;
export function canonicalizeInput(normalized: NormalizedDrawInput, seed: string): string;
export function canonicalizeRecords(records: DrawRecord[]): string;
export function stableStringify(value: unknown): string;
export function weightFor(participant: Pick<NormalizedParticipant, "itemIds" | "weight">, options: { weightMode: WeightMode }): number;
export function seededShuffle<T>(arr: readonly T[], rng: () => number): T[];
export function weightedPick<T extends Pick<NormalizedParticipant, "itemIds" | "weight">>(
  candidates: readonly T[],
  rng: () => number,
  options: { weightMode: WeightMode }
): { person: T; weight: number; random: number; totalWeight: number } | null;

export function xmur3(str: string): () => number;
export function sfc32(a: number, b: number, c: number, d: number): () => number;
export function makeRng(seed: string): () => number;
export function cryptoSeed(): string;
export function sha256Pure(text: string): string;
export function sha256(text: string): Promise<string>;

export function preflightCapFlow(normalized: NormalizedDrawInput): PreflightResult;
export function drawCapFlow(normalized: NormalizedDrawInput, rng: () => number): DrawRecord[];
export function drawMaxFlowRepeat(normalized: NormalizedDrawInput, rng: () => number): DrawRecord[];

export function ruleProfile(input: DrawInput): RuleProfile;
export function preflight(input: DrawInput): PreflightResult;
export function draw(input: DrawInput, opts?: { seed?: string }): Promise<DrawReceipt>;
export function validateAllocation(input: DrawInput, records: DrawRecord[], baseRecords?: DrawRecord[]): ValidationResult;
export function adjustResult(
  receipt: DrawReceipt,
  nextWinners: Array<string | null>,
  opts?: { finalizedAt?: string }
): Promise<AdjustOutcome>;
export function verify(receipt: DrawReceipt): Promise<VerificationResult>;

export function splitGraphemes(value: string): string[];
export function maskNameLevels(value: string, opts?: MaskOptions): string[];
export function maskName(value: string, opts?: MaskOptions): string;
export function maskNames(names: readonly string[], opts?: MaskOptions): string[];
