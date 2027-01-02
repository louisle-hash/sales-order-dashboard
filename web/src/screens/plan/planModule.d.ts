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
