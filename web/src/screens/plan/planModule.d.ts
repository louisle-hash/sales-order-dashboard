export const PLAN_TITLES: Record<string, string>;
export function mountPlan(host: HTMLElement, id: string): void;
export function reloadPlan(): void;
export function planOverdue(): number;
export function preloadPlan(): void;

export function publishForecast(): Promise<{ forecastVersionId?: string; version_name?: string; warnings?: string[]; skipped_item_codes?: string[] }>;
export function approvedForecast(): Promise<{ id: string; version_name: string; status: string; start_month: string; end_month: string; approved_at: string | null; created_at: string } | null>;
export function canRunMrp(): Promise<boolean>;
export function runMrpNow(runDate?: string, forecastVersionId?: string): Promise<string>;
export function setMsgText(t: string, fallback?: string): string;
export function editedPlanLines(): Promise<number>;
export function runConfirmText(): Promise<string>;
export interface SnapLine { code: string; name: string; group: string; month: string; zone: string; qty: number; cost: number; val: number; price: "ok" | "none" | "partial"; incomplete: boolean }
export interface SnapPlan { id: string; name: string; leadTime: number; status: string; bundle: boolean; deadline: { k: "sent" | "none" | "over" | "soon" | "ok"; txt: string; left: number | null }; firm: { month: string; orderByDate: string; arrivalDate: string } | null; lines: SnapLine[] }
export interface PlanSnap { installed: boolean; run: { id: string; runDate: string; completedAt: string } | null; cycle: { month: string; needDay: number } | null; plans: SnapPlan[]; alerts: { type: string; severity: string; code: string; supplier: string; message: string }[] }
export function planSnapshot(force?: boolean): Promise<PlanSnap>;
