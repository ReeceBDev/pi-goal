export type GoalStatus = "active" | "paused" | "budget_limited" | "loop_limited" | "complete";

export type GoalState = {
	version: 1;
	id: string;
	objective: string;
	status: GoalStatus;
	tokenBudget: number | null;
	tokensUsed: number;
	timeUsedSeconds: number;
	loopsUsed: number;
	createdAt: number;
	updatedAt: number;
};

export type GoalEventKind = "active" | "continuation" | "paused" | "resumed" | "cleared" | "budget_limited" | "loop_limited" | "complete";

/** The loop cap (rbowen, 2026-12-29: a goal re-prompted itself 800+ times and burned 96.4M
 * tokens in one hosted pi-web session). A goal may re-prompt itself at most eight times;
 * each fired continuation counts one loop, and the ninth attempt flips the goal to
 * loop_limited instead of firing. Deliberate human action (/goal resume) re-arms the loop. */
export const GOAL_LOOP_LIMIT = 8;

/** Fire one continuation loop, or cap the goal when the limit is spent. Pure so the mutable
 * counter stays on the persisted GoalState (session-scoped by construction, per the 2026-12-27
 * session-state rule) and survives restarts and relay restores. A state restored from an old
 * record without the counter starts from zero. */
export function advanceGoalLoop(state: GoalState, now = Date.now()): { next: GoalState; limited: boolean } {
	const previous = Number.isFinite(state.loopsUsed) ? state.loopsUsed : 0;
	const loopsUsed = previous + 1;
	if (loopsUsed > GOAL_LOOP_LIMIT) {
		return { next: { ...state, status: "loop_limited", updatedAt: now }, limited: true };
	}
	return { next: { ...state, loopsUsed, updatedAt: now }, limited: false };
}

export function parseTokenBudget(input: string): { objective: string; tokenBudget: number | null; error?: string } {
	const match = input.match(/(?:^|\s)--tokens(?:=|\s+)(\S+\s*[kKmM]?)(?:\s|$)/);
	if (!match) return { objective: input.trim(), tokenBudget: null };

	const raw = match[1].replace(/\s+/g, "");
	const suffix = raw.slice(-1).toLowerCase();
	const numeric = suffix === "k" || suffix === "m" ? raw.slice(0, -1) : raw;
	const value = Number(numeric);
	if (!Number.isFinite(value) || value <= 0) {
		return { objective: input.trim(), tokenBudget: null, error: "Token budget must be positive." };
	}
	const multiplier = suffix === "m" ? 1_000_000 : suffix === "k" ? 1_000 : 1;
	const tokenBudget = Math.round(value * multiplier);
	const objective = (input.slice(0, match.index) + " " + input.slice((match.index ?? 0) + match[0].length)).trim();
	return { objective, tokenBudget };
}

export function normalizeTokenBudget(value: unknown): { tokenBudget: number | null; error?: string } {
	if (value == null) return { tokenBudget: null };
	const tokenBudget = Math.round(Number(value));
	if (!Number.isFinite(tokenBudget) || tokenBudget <= 0) {
		return { tokenBudget: null, error: "tokenBudget must be a positive number when provided." };
	}
	return { tokenBudget };
}

export function formatTokens(value: number): string {
	if (value >= 1_000_000) return `${Math.round(value / 100_000) / 10}M`;
	if (value >= 1_000) return `${Math.round(value / 100) / 10}K`;
	return String(value);
}

export function formatElapsed(seconds: number): string {
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	const remMinutes = minutes % 60;
	return remMinutes ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

export function statusLine(state: GoalState | null): string | undefined {
	if (!state) return undefined;
	const budget = state.tokenBudget ? ` (${formatTokens(state.tokensUsed)} / ${formatTokens(state.tokenBudget)})` : ` (${formatElapsed(state.timeUsedSeconds)})`;
	if (state.status === "active") return `Pursuing goal${budget}`;
	if (state.status === "paused") return "Goal paused (/goal resume)";
	if (state.status === "budget_limited") return state.tokenBudget ? `Goal unmet${budget}` : "Goal abandoned";
	if (state.status === "loop_limited") return `Goal loop capped at ${GOAL_LOOP_LIMIT} (/goal resume)`;
	return `Goal achieved${budget}`;
}

export function goalUsage(state: GoalState): string {
	if (state.tokenBudget != null) return `${formatTokens(state.tokensUsed)} / ${formatTokens(state.tokenBudget)} tokens`;
	return formatElapsed(state.timeUsedSeconds);
}

export function truncateObjective(objective: string, max = 96): string {
	const singleLine = objective.replace(/\s+/g, " ").trim();
	return singleLine.length > max ? `${singleLine.slice(0, max - 1)}…` : singleLine;
}

export function goalEventStatus(kind: GoalEventKind): string {
	const labels: Record<GoalEventKind, string> = {
		active: "active",
		continuation: "continuing",
		paused: "paused",
		resumed: "resumed",
		cleared: "cleared",
		budget_limited: "budget reached",
		loop_limited: "loop cap reached",
		complete: "achieved",
	};
	return labels[kind];
}

export function createGoalState(objective: string, tokenBudget: number | null, now = Date.now(), random = Math.random()): GoalState {
	return {
		version: 1,
		id: `${now}-${random.toString(16).slice(2)}`,
		objective,
		status: "active",
		tokenBudget,
		tokensUsed: 0,
		timeUsedSeconds: 0,
		loopsUsed: 0,
		createdAt: now,
		updatedAt: now,
	};
}

/** Validate a goal state received over the relay restore channel (the context-relay handoff
 * record carries the handing-off session's active goal verbatim). Returns a clean GoalState,
 * or null when the payload is not a well-formed active goal — restore never adopts partial
 * data, a non-active status, or a foreign version. */
export function sanitizeRestoredGoal(input: unknown): GoalState | null {
	const g = input as Partial<GoalState> | null | undefined;
	if (!g || typeof g !== "object") return null;
	if (
		g.version !== 1 ||
		typeof g.id !== "string" || g.id === "" ||
		typeof g.objective !== "string" || g.objective.trim() === "" ||
		g.status !== "active" ||
		(g.tokenBudget !== null && typeof g.tokenBudget !== "number") ||
		typeof g.tokensUsed !== "number" || !Number.isFinite(g.tokensUsed) ||
		typeof g.timeUsedSeconds !== "number" || !Number.isFinite(g.timeUsedSeconds) ||
		(g.loopsUsed !== undefined && (typeof g.loopsUsed !== "number" || !Number.isFinite(g.loopsUsed) || g.loopsUsed < 0)) ||
		typeof g.createdAt !== "number" || !Number.isFinite(g.createdAt) ||
		typeof g.updatedAt !== "number" || !Number.isFinite(g.updatedAt)
	) return null;
	return {
		version: 1,
		id: g.id,
		objective: g.objective,
		status: "active",
		tokenBudget: g.tokenBudget ?? null,
		tokensUsed: g.tokensUsed,
		timeUsedSeconds: g.timeUsedSeconds,
		loopsUsed: g.loopsUsed ?? 0,
		createdAt: g.createdAt,
		updatedAt: g.updatedAt,
	};
}

export function accountGoalTurn(state: GoalState, tokenDelta: number, elapsedSeconds: number, now = Date.now()): GoalState {
	let next: GoalState = {
		...state,
		tokensUsed: state.tokensUsed + Math.max(0, tokenDelta),
		timeUsedSeconds: state.timeUsedSeconds + Math.max(0, elapsedSeconds),
		updatedAt: now,
	};
	if (next.status === "active" && next.tokenBudget != null && next.tokensUsed >= next.tokenBudget) {
		next = { ...next, status: "budget_limited" };
	}
	return next;
}
