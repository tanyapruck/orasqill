---
name: orasqill-lite
disable-model-invocation: true
user-invocable: true
description: For a lead delegating or handing over unfinished work. Skip for routine solo work and assigned workers.
---

# Lightweight team handoff

Before the first dispatch, save a short note in the project's existing handoff location (or HANDOFF.md if none). Include the owner's exact acceptance conditions (including which results to combine), open items, dependencies, expected output/evidence paths and assigned scopes. For a new task, link its canonical note once from the owner page in Admin or its configured equivalent if it exists. Do not duplicate status there.

Give each worker only its job, source and expected evidence. For a non-repeatable action specify the business key and authoritative source row/fields; verify the exact payload before acting and do not guess. Workers save outputs or receipts and return their locations; no extra catalog reading or handoff edits. A blocker is not a success artifact.

Only the lead sets the current state. Check actual outputs against the original acceptance conditions; replace each item's current status, including any blocker and next step. On takeover check the handoff, active owners and durable evidence first. Reconcile completed work even if nobody reported back; do not repeat an uncertain effect or overlap a live writer. If evidence is inaccessible, label it unverified and continue independent work.

This pattern does not replace active checkpoints, project permissions, owner decisions, coding prerequisites, or formal audit/acceptance authority.
