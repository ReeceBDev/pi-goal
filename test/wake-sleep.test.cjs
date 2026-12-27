const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test, after, beforeEach } = require("node:test");
const { createJiti } = require("jiti");

const jiti = createJiti(__filename);
const { hasPendingWakeWaiter } = jiti("../.pi/extensions/pi-goal/index.ts");

const SESSION = "01a2b9af-2035-762f-80c9-dce4ef01d74b";
const FOREIGN = "ffff0000-aaaa-762f-80c9-ffffffffffff";
const SPOOL = mkdtempSync(join(tmpdir(), "pi-goal-wake-spool-"));
const PENDING = join(SPOOL, "pending");

// hasPendingWakeWaiter reads the spool root from WAKE_SPOOL_DIR at call time, so the test
// points it at a private temp spool and never touches the live ~/.framework/wake.
process.env["WAKE_SPOOL_DIR"] = SPOOL;

beforeEach(() => {
	rmSync(PENDING, { recursive: true, force: true });
});

after(() => {
	rmSync(SPOOL, { recursive: true, force: true });
	delete process.env["WAKE_SPOOL_DIR"];
});

function writeWaiterFile(name, session) {
	mkdirSync(PENDING, { recursive: true });
	writeFileSync(
		join(PENDING, name),
		JSON.stringify({ repo: "ReeceBDev/pi-goal", sha: "00000000deadbeef", session, created: Date.now(), expiry: Date.now() + 60_000 }),
	);
}

function myWaiterName() {
	return `ReeceBDev_pi-goal-00000000-${SESSION.slice(0, 24)}.json`;
}

test("a missing pending dir is the ordinary nothing-waiting case", () => {
	assert.equal(hasPendingWakeWaiter(SESSION), false);
});

test("an armed waiter addressed to this session means asleep", () => {
	writeWaiterFile(myWaiterName(), SESSION);
	assert.equal(hasPendingWakeWaiter(SESSION), true);
});

test("a waiter whose content names another session does not count", () => {
	writeWaiterFile(`ReeceBDev_pi-goal-00000000-${FOREIGN.slice(0, 24)}.json`, FOREIGN);
	assert.equal(hasPendingWakeWaiter(SESSION), false);
});

test("a filename carrying my key with foreign content does not count", () => {
	// Name embeds this session's 24-char slice, content names a foreign session: the
	// content is the authority (the same ownership law as hasHandoffRecord).
	writeWaiterFile(myWaiterName(), FOREIGN);
	assert.equal(hasPendingWakeWaiter(SESSION), false);
});

test("a partial write is skipped without throwing", () => {
	mkdirSync(PENDING, { recursive: true });
	writeFileSync(join(PENDING, myWaiterName()), "{ truncated");
	assert.equal(hasPendingWakeWaiter(SESSION), false);
});

test("an empty session id never matches anything", () => {
	writeWaiterFile(myWaiterName(), SESSION);
	assert.equal(hasPendingWakeWaiter(""), false);
});
