# pi-goal

![pi-goal](docs/assets/pi-goal-poster.png)

Persistent autonomous goals for [pi](https://github.com/badlogic/pi-mono).

`pi-goal` adds a `/goal` command and goal tools so Pi can keep working toward a long-running, thread-scoped objective until the goal is complete, paused, cleared, or token-budget-limited.

## Install

```bash
pi install npm:pi-goal
```

Or from git:

```bash
pi install git:github.com/Michaelliv/pi-goal
```

## Usage

```text
/goal improve benchmark coverage until the suite has strong evidence
/goal --tokens 50k finish the migration and verify tests
/goal
/goal status
/goal pause
/goal resume
/goal clear
/goal statusbar off
```

When a goal is active, the extension shows compact visible lifecycle markers like `Goal active` and `Goal continuing`; expand them with `ctrl+o` to inspect the objective and usage. The full continuation instructions ride along as the content of that custom message, so the model always has the objective and audit guidance in the transcript while the renderer keeps the visible UI compact.

The same Pi agent keeps running normal turns in the same session context until it calls `update_goal({ status: "complete" })`, the user pauses/clears it, or the token budget is reached. Reloading Pi pauses an active goal instead of silently resuming it; use `/goal resume` to continue.

## What it adds

- `pi-goal-writer` skill: draft and review strong `/goal` objectives with evidence-based success criteria
- `/goal [--tokens 50k] <objective>`: set or replace a goal
- `/goal` or `/goal status`: show the current goal
- `/goal pause`: stop autonomous continuation without deleting the goal
- `/goal resume`: reactivate a paused goal
- `/goal clear`: remove the goal
- `/goal statusbar on|off`: show or hide the footer status line
- `create_goal` tool: model can set or replace the current goal only when explicitly requested
- `get_goal` tool: read current goal state
- `update_goal` tool: model can only mark the goal `complete`
- `get_goal` and `update_goal` are only exposed to the model while a goal is `active`; paused, cleared, complete, and budget-limited goals hide them so unrelated sessions are not tempted to call them
- footer status: `Pursuing goal`, `Goal paused`, `Goal achieved`, or `Goal unmet`

## Flow

```text
/goal <objective>
  -> persist goal in the current Pi session
  -> show compact Goal marker and footer status
  -> deliver continuation instructions as the marker's message content
  -> trigger an agent turn
  -> account time/tokens on turn_end
  -> queue another continuation on agent_end while active
  -> stop when update_goal marks complete, user pauses/clears, or budget is hit
```

## Completion behavior

The model is instructed to audit completion against real evidence before calling `update_goal`. The `update_goal` tool deliberately accepts only `status: "complete"`; pausing, resuming, clearing, and budget limiting are controlled by the user or extension runtime. The final turn is still accounted even when the model completes the goal mid-turn.

## State

Goal state is stored as Pi custom session entries with `customType: "pi-goal"`. It follows the active session branch, survives reloads, and does not require an external database.

## Handoff transfer

When a Pi session running the [context-relay](https://github.com/ReeceBDev/agentic-framework-2) handoff extension hands off to a successor agent, its active goal transfers too: at handoff the relay records the session's active goal in its durable handoff record, and the successor-side relay emits it over the `pi-goal:restore` event channel at the takeover message. This extension listens on that channel, validates the payload (`sanitizeRestoredGoal` — only a well-formed, active goal is adopted), and persists it as the successor's own goal: same goal id, same token usage and budget, so the continuation loop keeps running across the handoff without a gap. Restore never replaces an existing goal and never adopts a paused, budget-limited, or completed goal. The reverse direction is guarded too: once a session's own handoff record exists in the relay's wake spool, that session has already handed off — `queueContinuation` checks the record (keyed read, O(1)) and stops re-prompting it, so the handing-off session settles at once instead of looping until the relay's context wall.

## Sleep respect (the Wake System)

An agent sleeps using the Wake System when it registers a CI/deploy wait (`register_wait`) and ends its turn to wait for the `Wake:` notice or the expiry notice. The continuation loop respects that sleep: before queueing a continuation it checks the wake spool's `pending/` for an armed waiter addressed to this session (`hasPendingWakeWaiter` — filename carries the session's 24-char key, the file's `session` field is the authority), and stays quiet while one is armed. Nudging a sleeping agent would otherwise spam it awake — the live failure this replaces fired three continuations in 46 seconds straight after a `register_wait` plus turn end. The goal loop resumes at the wake itself: the notice lands as a user message, that turn ends with the waiter consumed, and its `agent_end` re-queues the loop. Because the identity is the spool's session key — the same key the relay adoption (`wake:adopt`) renames to the successor — a relay successor inherits the sleep respect together with the adopted waiters and the transferred goal, with no extra machinery here.

## License

MIT
