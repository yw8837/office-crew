# 0054: Prompt assembly keeps 0023's rules, a busy agent's skills go to the prompt head by word overlap, Claude can list unattached skills by name only, and a continued card conversation isn't sent the same rules again (replaces 0023)

- Status: Accepted
- Date: 2026-12-17
- Related: [0023](0023-prompt-assembly-for-cache-and-fresh-meeting-turns.md) (replaced; its updates of 2026-12-11, 12-14 and 12-15 stay the history), [0026](0026-usage-breakdown-limit-cap-and-lean-profile.md) (lean profile, measured Claude Code overhead), [0044](0044-agents-study-and-learn-from-work.md) (learned block), [0031](0031-two-options-and-asking-the-lead.md) (ask-the-lead block), `server/orchestrator.js` (`#system`, `#skillIndex`, `#runAgent`, `#prompt`, `ruleSent`), `server/skill-pick.js`, `server/catalog.js` (`claudeSkillOverrides`), `server/providers/claude.js` (`crewSettings`), `server/learn.js` (`learnedRuleBody`, `learnedKeyLine`), `server/index.js` (`cliSkillTrim`, `skillPins`), `public/js/views/settings.js`, `public/js/views/manage.js`, `test/lean-skills.test.js`, `test/card-block.test.js` (6), `test/prompt-size.test.js`, `test/measure/prompt-compare.js`

## Context

0023 had three revisions, so by the rule in `README.md` its changes go into a new record. Two pressures: an agent with many attached skills sends every skill line in each new conversation, and the much larger list is the one the CLI itself loads from the user's skill folder (on one test PC, 89 Claude skills with about 19,900 characters of names and descriptions). And 0023 (2026-12-14, item 2) left out unchanged blocks from a continued card conversation but still sent the same rule texts every call.

## What stays from 0023

An agent's system instructions are the same on every call (work folder last, `test/prompt-prefix.test.js`); per-call lines go at the front of the first prompt (`head`), and a continued conversation gets only the head lines, note items and blocks it hasn't had (`convSent`, `noteHashes`, `HEAD_AGAIN`, `BLOCKS_AGAIN` = 10). The goal block is sent every call. A Claude `compact_boundary` clears the record. Meeting turns send only what is new, long sessions hold meetings in new conversations, skills go by path to an app-data copy (`handoff/_skills/`). The details are in 0023.

## Options

- Trim the rule texts in place (drop the explanations of what the code does after): saves 100 to 150 characters a call, but a missed format costs a whole extra call (the closing-lines re-ask). Not done here.
- Move rules into code checks only: the checks already exist; the text is their specification. Not done.
- Search skills by meaning (embeddings): a model or a service, against decision 0001. Word overlap (BM25) in plain JavaScript instead.
- Choose the CLI's own skills per task: that list is at the front of Claude Code's own system prompt, so changing it per call would break its cache. Per agent only.

## Decision

1. **Skill candidates (more than 6 attached skills given by path).** `#system` writes the list (name, description, copy path) to `handoff/_skills/_index-<agent>/index.md` and puts one line pointing at it in the system instructions, which stay the same for that agent whatever the task. The head of a new conversation gets "Skills that may fit this task": the read-before-use line, the agent's pinned skills (`agent.skillPins`, "Always include" in the agent editor), a research role's default skills, and the 4 best by BM25 over name, description and Korean description against the request, the goal and the current card's title and done line. Latin text is split into lower-case words (common English words dropped), Korean, Chinese and Japanese into two-character pieces. When no other skill scores above 0, all of them are listed. A line names the list file for the rest. A continued conversation gets only candidates it hasn't had (`convSent.skills`; all again at `HEAD_AGAIN`). At 6 or fewer, or when skills go as text, nothing changes. If the list file can't be written, the full list stays in the system instructions.
2. **The CLI's own skill list (setting `cliSkillTrim`, off by default).** When on, each Claude run's temporary `--settings` file gets `skillOverrides`: every skill in the Claude skills folder (`~/.claude/skills`, by its `name`) is `"name-only"` unless a skill of the same name is attached to the agent (`"on"`). The app reads the folder it already scans and writes nothing in the user's CLI folders. Codex has no checked equivalent.
3. **Rules once per continued card conversation.** In a goal's work call with block tracking, the blocked rule, the fixed part of the learned rule (its key line with this turn's random key is always sent) and the ask-the-lead rule (its text holds the remaining count) are hashed like blocks; when the continued conversation already received the same text, the rule is left out and one line says which (`[Rules unchanged from earlier in this conversation: ...]`). The closing-lines rule and the outside rule are always sent. A new conversation, another AI, a compaction and every 10th continued call get everything, as for blocks.

## Consequences

Measured with the test CLIs (`prompt-audit.js --pad --only c,e,f --savings lean --skills-by path`, before = the parent commit): scene `f` 63,237 to 62,486 characters (-1.2%), scene `c` 72,339 to 71,989 (-0.5%), each continued card call -371 characters in Korean; scene `e` (2 skills) unchanged. A one-off 10-skill agent: first call 4,069 to 1,614 characters (system 3,571 to 509); a continued call that raises two new candidates sends +926, because that conversation's system instructions no longer hold the whole list. Characters, not tokens.

Checked once with a real Claude Code (2026-12-17, one `-p` call each way, empty folder, "Reply with just OK.", 90 skills in the Claude skills folder all set to name-only, the same deny rules both times): input tokens 77,777 without `skillOverrides`, 72,618 with it (-5,159, -6.6%), so the setting from `--settings` is applied in `-p` runs. The saving depends on how many skills the folder holds and how long their descriptions are. Not checked: how it combines with the user's own `skillOverrides` (the documentation says `--settings` sits above user, project and local files, but not whether object keys merge), and whether a skill renamed in its front matter is matched by that name. Marketplace plugin skills aren't affected (documentation). Word overlap misses a skill described in other words; the list file line, pins and the all-on-zero rule are the fallback. Answer quality with fewer rule repeats was not measured; the count of closing-lines re-asks in the progress notes is the number to watch.

To undo: turn `cliSkillTrim` off; set `SKILL_TOP` very high in `server/skill-pick.js`; make `ruleSent` return `false`.
