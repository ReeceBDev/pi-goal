const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const indexSource = readFileSync(join(__dirname, "../.pi/extensions/pi-goal/index.ts"), "utf8");

test("persisting a non-active goal cancels any queued continuation", () => {
	assert.match(
		indexSource,
		/if \(next\?\.status !== "active"\) \{\s*continuationQueued = false;\s*\}/,
	);
});

test("relay restore adopts only a validated active goal for this session", () => {
	assert.match(indexSource, /pi\.events\?\.on\?\.\("pi-goal:restore",/);
	assert.match(indexSource, /sanitizeRestoredGoal\(d\.goal\)/);
	assert.match(indexSource, /if \(!restored \|\| goal != null\) return;/);
	assert.match(indexSource, /if \(d\.sessionId !== \(ctx\.sessionManager\.getSessionId\(\) \?\? ""\)\) return;/);
	assert.match(indexSource, /persist\(pi, ctx, restored\);/);
});

test("session context is captured at start and cleared at shutdown for the restore channel", () => {
	assert.match(indexSource, /let sessionCtx: ExtensionContext \| null = null;/);
	assert.match(indexSource, /pi\.on\("session_start", \(event, ctx\) => \{\s*sessionCtx = ctx;/);
	assert.match(indexSource, /pi\.on\("session_shutdown", \(\) => \{\s*sessionCtx = null;\s*\}\);/);
});

test("a handed-off session never self-continues its goal", () => {
	assert.match(indexSource, /function hasHandoffRecord\(sessionId: string\): boolean \{/);
	assert.match(indexSource, /record\["session"\] === sessionId && typeof record\["handoffPath"\] === "string"/);
	assert.match(indexSource, /if \(sessionId !== "" && hasHandoffRecord\(sessionId\)\) return;/);
	assert.match(indexSource, /function queueContinuation\(pi: ExtensionAPI, ctx: ExtensionContext, state: GoalState\)/);
	assert.match(indexSource, /queueContinuation\(pi, ctx, goal\);/);
	assert.match(indexSource, /queueContinuation\(pi, ctx, next\);/);
});

test("a session asleep on the Wake System never gets a continuation nudge", () => {
	// An armed wake waiter (register_wait pending file addressed to this session in the
	// spool's pending/) means the agent ended its turn to wait for the Wake:/expiry notice:
	// continuing here would spam it awake (2026-12-27 live: three continuations in 46 s
	// straight after register_wait). The identity is the spool's session key, so the relay
	// successor inherits the respect with the adopted waiters.
	assert.match(indexSource, /export function hasPendingWakeWaiter\(sessionId: string\): boolean \{/);
	assert.match(indexSource, /const spool = process\.env\["WAKE_SPOOL_DIR"\] \?\? `\$\{homedir\(\)\}\/\.framework\/wake`;/);
	assert.match(indexSource, /if \(waiter && waiter\["session"\] === sessionId\) return true;/);
	assert.match(indexSource, /if \(sessionId !== "" && hasPendingWakeWaiter\(sessionId\)\) return;/);
});

test("the extension carries no timers", () => {
	assert.doesNotMatch(indexSource, /setTimeout|setInterval/);
});
