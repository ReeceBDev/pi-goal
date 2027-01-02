const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { createJiti } = require("jiti");

const jiti = createJiti(__filename);
const { GOAL_LOOP_LIMIT, advanceGoalLoop, createGoalState, goalEventStatus, sanitizeRestoredGoal, statusLine } = jiti("../.pi/extensions/pi-goal/goal-state.ts");

const indexSource = readFileSync(join(__dirname, "../.pi/extensions/pi-goal/index.ts"), "utf8");

test("the loop cap is 8", () => {
	assert.equal(GOAL_LOOP_LIMIT, 8);
});

test("advanceGoalLoop counts fired continuations up to the limit", () => {
	let state = createGoalState("ship it", null, 42, 0.5);
	for (let i = 1; i <= GOAL_LOOP_LIMIT; i++) {
		const { next, limited } = advanceGoalLoop(state, 100 + i);
		assert.equal(limited, false, `loop ${i} must still fire`);
		assert.equal(next.status, "active");
		assert.equal(next.loopsUsed, i);
		assert.equal(next.updatedAt, 100 + i);
		state = next;
	}
	assert.equal(state.loopsUsed, GOAL_LOOP_LIMIT);
});

test("advanceGoalLoop caps the goal after the eighth loop without counting a ninth", () => {
	const state = { ...createGoalState("ship it", null, 42, 0.5), loopsUsed: GOAL_LOOP_LIMIT };
	const { next, limited } = advanceGoalLoop(state, 500);
	assert.equal(limited, true);
	assert.equal(next.status, "loop_limited");
	assert.equal(next.loopsUsed, GOAL_LOOP_LIMIT, "the refused ninth loop is not counted");
	assert.equal(next.updatedAt, 500);
});

test("advanceGoalLoop treats a pre-cap state without the counter as zero", () => {
	const state = { ...createGoalState("ship it", null, 42, 0.5), loopsUsed: undefined };
	const { next, limited } = advanceGoalLoop(state, 60);
	assert.equal(limited, false);
	assert.equal(next.loopsUsed, 1);
});

test("sanitizeRestoredGoal defaults a missing counter to zero and carries a valid one", () => {
	const goal = createGoalState("ship it", null, 42, 0.5);
	delete goal.loopsUsed;
	assert.equal(sanitizeRestoredGoal({ ...goal }).loopsUsed, 0);
	assert.equal(sanitizeRestoredGoal({ ...goal, loopsUsed: 3 }).loopsUsed, 3);
	assert.equal(sanitizeRestoredGoal({ ...goal, loopsUsed: -1 }), null);
	assert.equal(sanitizeRestoredGoal({ ...goal, loopsUsed: Number.NaN }), null);
});

test("statusLine and goalEventStatus describe the capped state", () => {
	assert.equal(statusLine({ ...createGoalState("ship it", null, 42, 0.5), status: "loop_limited" }), "Goal loop capped at 8 (/goal resume)");
	assert.equal(goalEventStatus("loop_limited"), "loop cap reached");
});

test("queueContinuation consults the cap and persists the counted state before firing", () => {
	assert.match(indexSource, /const \{ next, limited \} = advanceGoalLoop\(goal\);/);
	assert.match(indexSource, /persist\(pi, ctx, next\);/);
	assert.match(indexSource, /emitGoalEvent\(pi, "loop_limited", next, \{ triggerTurn: true, deliverAs: "followUp" \}\);/);
	assert.match(indexSource, /emitGoalEvent\(pi, "continuation", next, \{ triggerTurn: true, deliverAs: "followUp" \}\);/);
});

test("the loop_limited event tells the LLM to wrap up and names /goal resume", () => {
	assert.match(indexSource, /case "loop_limited":\s*return loopLimitPrompt\(state\);/);
	assert.match(indexSource, /reached its continuation-loop limit \(\$\{GOAL_LOOP_LIMIT\} loops\)/);
	assert.match(indexSource, /marked the goal as loop_limited/);
	assert.match(indexSource, /re-arm the loop with \/goal resume/);
});

test("the continuation prompt shows the loop budget", () => {
	assert.match(indexSource, /- Continuation loops used: \$\{Number\.isFinite\(state\.loopsUsed\) \? state\.loopsUsed : 0\} of \$\{GOAL_LOOP_LIMIT\}/);
});

test("resuming re-arms the loop cap; pausing leaves the counter untouched", () => {
	assert.match(indexSource, /\.\.\.\(trimmed === "resume" \? \{ loopsUsed: 0 \} : \{\}\)/);
	assert.match(indexSource, /Resuming is a deliberate human action: it re-arms the loop cap/);
});

test("a restored pre-cap record starts from zero at session_start", () => {
	assert.match(indexSource, /loopsUsed: Number\.isFinite\(restored\.goal\.loopsUsed\) \? restored\.goal\.loopsUsed : 0/);
});
