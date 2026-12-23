# 0057: A session can send each message to the one agent that fits it, picked by code

- Status: Accepted
- Date: 2026-12-22
- Related: [0043](0043-role-templates-and-permissions.md) (role kinds), [0046](0046-team-layers-and-goal-team-proposal.md) and [0052](0052-card-level-routing.md) (which model an agent uses), [0054](0054-prompt-assembly-skill-candidates-and-rules-once.md) (the same word overlap score), `server/experts.js`, `server/orchestrator.js` (`send`, `#experts`), `test/outer-tools.test.js`, `test/measure/expert-bench.js`

## Context

Auto-routing picks a model for an agent, and in goal mode the lead picks owners for task cards. An ordinary message still went to the whole team or to the agent chosen by hand. The owner wanted something like a mixture of experts inside the app: only the fitting agent works.

## Options

- Ask a model to route: likely better on unclear requests, but a Claude Code call costs seconds and tens of thousands of tokens before any work starts.
- Embeddings: a model or a service, against 0001.
- Word rules plus word overlap in plain code: free and instant, weaker on requests without a telling word.

## Decision

`pickExpert` reads the kind of work from word rules in four languages (the last clause counts most), matches it to each agent's role kind, and breaks ties by BM25 over the agent's name, role, instructions and skill names. Candidates are the team's agents, or all agents without a team; agents whose AI is signed out or resting are left out. A conversation with a model on this PC (a local model, or an API profile whose address is this PC) stays with such models, and one with a cloud AI stays with cloud AIs (0007). A short reply, or a request with no clear kind, stays with the agent that is working or answered last (for a queued message, the one the queue ends with), else the session's own agent, the team's lead or the default agent. It is off by default: a switch in the message box per session, or `@auto` (`@알아서`) for one message. A name typed or picked by hand always wins, and it isn't used for goals, scheduled runs or "Interject now". The message shows who was picked.

## Consequences

- Score: 140 requests written by another agent that hadn't seen the rules, half of them without the obvious word, seven roles (guessing gives 14%). The first rules got 51%. After tuning on one half, the other half, never looked at, got 52 of 70 (74%). The author's own set got 97%, which says little. One pick takes about 0.03 ms and no tokens.
- So about one in four unclear requests goes to a neighbouring role. That is why it is off by default and shows its choice.
- One agent answers instead of the whole team; combining several answers isn't covered.
