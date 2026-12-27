const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const indexSource = readFileSync(join(__dirname, "../.pi/extensions/pi-goal/index.ts"), "utf8");
const readme = readFileSync(join(__dirname, "../README.md"), "utf8");

test("create_goal tool carries strong goal-writing contract", () => {
	assert.match(indexSource, /A goal must be a durable, evidence-checkable work contract/);
	for (const phrase of [
		"outcome, verification surface, constraints, boundaries, iteration policy, and blocked stop condition",
		"Do not infer goals from ordinary coding tasks or one-off prompts",
		"Use this objective shape when possible",
		"verified by <specific evidence>, while preserving <constraints>",
		"Prefer a self-contained objective that survives continuation turns and context compaction",
		"ask a clarifying question if missing success criteria or boundaries materially affect the contract",
	]) {
		assert.match(indexSource, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
	}
});

test("create_goal uses upsert semantics for explicitly requested goals", () => {
	assert.match(indexSource, /sets or replaces the current thread goal/);
	assert.match(indexSource, /When called, create_goal replaces any existing goal with the new objective/);
	assert.doesNotMatch(indexSource, /replaceExisting/);
	assert.doesNotMatch(indexSource, /This thread already has a goal/);
});

test("update_goal remains completion-only in schema and guidance", () => {
	assert.match(indexSource, /name: "update_goal"/);
	assert.match(indexSource, /enum: \["complete"\]/);
	assert.match(indexSource, /Do not use update_goal to pause, resume, abandon, or budget-limit a goal/);
});

test("goal state is scoped per session, not per module", () => {
	// pi-web's daemon compiles each extension once and shares the compiled factory
	// across every session (the extension loader's extensionCache): any mutable state
	// at module level is global to the whole daemon. Every `let` the extension mutates
	// must live inside the per-session piGoal() factory so each session closes over
	// its own goal, context, and continuation flags (2026-12-27 cross-session leak).
	const exportIndex = indexSource.indexOf("export default function piGoal");
	assert.ok(exportIndex > 0, "the per-session factory must exist");
	for (const decl of [
		"let goal:",
		"let statusBarEnabled",
		"let activeTurnStartedAt",
		"let activeGoalThisTurnId",
		"let continuationQueued",
		"let sessionCtx",
	]) {
		const at = indexSource.indexOf(decl);
		assert.ok(at > exportIndex, `${decl} must be declared inside piGoal(), after the export (found at ${at})`);
	}
	assert.ok(!/\blet goal:\s*GoalState/.test(indexSource.slice(0, exportIndex)), "no module-level goal state may precede the factory");
});

test("README documents the model-set goal and completion accounting contracts", () => {
	assert.match(readme, /`create_goal` tool: model can set or replace the current goal only when explicitly requested/);
	assert.match(readme, /The final turn is still accounted even when the model completes the goal mid-turn/);
});
