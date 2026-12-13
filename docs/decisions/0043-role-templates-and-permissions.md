# 0043: One table of role templates sets a new agent's permission, skills and the goal cards it takes; existing agents change only when the user applies it

- Status: Accepted
- Date: 2026-12-09
- Related: 0013 (role notes), 0017 (research turns and web search, revised), 0018 (task cards), 0024 (team proposal from a document), 0027 (raising a card to a higher tier), 0029 (which permissions can change files), 0036 (plan roster)

## Revision (2026-12-11, with [0046](0046-team-layers-and-goal-team-proposal.md))

The role kinds of this table (plus `general` for roles with no template) are what a layer in the layer table covers. Auto routing now finds an agent's layer by its saved layer or by its role kind, and uses that layer's model before the old name-based guess. The templates themselves (permission, skills, cards) are unchanged, and a layer never changes a permission.

## Revision (2026-12-11, with [0047](0047-roles-on-a-goal.md))

The card kinds a role template takes are also written in the plan prompt's roster as advice, and when the user hands a task card to another member the app says (and doesn't block) when that member's template doesn't usually take that card kind.

## Context

People want "one agent, one permission": a researcher, a planner, a marketer, each with a clear set of what it may do. Before this, the pieces were scattered. The new-agent screen gave a research role the research skills and "Auto decide" (a narrow word check in `server/routing.js`), the server gave the same defaults to agents made through the API, the role kind used by routing lived in two copies (server and the skill picker, already drifting apart), and goal mode let the lead give any card to anyone with nothing to say when a read-only planner got a card that changes files.

## Options

1. Keep per-feature checks and add more of them. Cheap, but every new role adds another place that can drift.
2. Store a role template on each agent and enforce it at run time (refuse cards, force permissions). Strong, but it changes the data format and takes choices away from the user; a wrong template would block real work.
3. One shared table that fills values at the moments the user is looking (new agent, an "Apply template" button) and warns where an assignment doesn't fit, without storing anything new and without blocking. Chosen.

## Decision

1. `public/js/role-presets.js` (no DOM, no dependencies) holds the table and is imported by the server and the screens. It also holds `roleKind` and the narrow research check `isResearchRole`; `server/routing.js` and `public/js/views/skillpick.js` re-export them, so there is one role check.
2. Templates: research (Auto decide, research skills when installed, web search in research turns, cards: research · check), planning (Read-only, research · check), marketing (Allow file edits, research · write), writing (Allow file edits, write · research), organizing (Allow file edits, write · check), development (Allow file edits, build · write · check), review (Default, check · research). Marketing words pick the marketing template only when the role has no research, review or build word; routing still treats marketing as general. A role with no template word has no template. Picking a template uses the same words as `roleKind` in Korean, Chinese and Japanese (planning also knows 企画, 企划, 策划, 规划, which `roleKind` now has too), but English words only at the start of a word, and for development only whole words (dev, developer, development, code, coder, coding), so devil, DevRel or Decoder pick nothing. English "design" picks no template (there is no design template yet; it would otherwise fall into planning, which is read-only), while routing still reads it as analysis. Every role in the editor's role list gives the same template in all four UI languages.
3. The research template's Auto decide applies only to the narrow research words (research, 조사, リサーチ…), as before; a role with only a broad word such as "search" gets Default, but keeps the research skills and web search like before.
4. New agent (screen): picking a role fills the template's permission (until the user picks one by hand) and, for research, the skills as before. The editor shows the template, what it fills and the cards it takes. If the template raised the permission above Default, the editor says from what to what and asks once more before it creates the agent (Create and "Save and try"). Where Auto decide works like Allow all (Gemini CLI, ACP agents, or such an AI among the auto-routing candidates), that question says so too, and so does the Apply template question.
5. New agent (API, outside the screen): only the research template fills the permission and skills when they aren't sent, exactly as before. Other templates never raise a permission the user hasn't seen.
6. Existing agent: nothing changes when its role changes. The "Apply template" button copies the template's permission and adds its skills into the editor (skills already on stay on); if the permission goes up it first shows from what to what and asks; the toast names the skills it added. The user still presses Save.
7. Goal mode: the plan card shows a warning line on each card of the goal now running that is waiting, running or blocked, looking at its current owner (after a card is raised to a higher tier, the new owner), when that owner doesn't fit: the owner's template doesn't take that card kind, or the card writes or builds and the owner's saved permission can't change files (Read-only, Default). It doesn't block, reassign or change the plan prompt; the user decides (pause, stop, or edit the team).
8. Ordinary runs give research web search by the template's `web` flag, read with the broad `roleKind` check as before. The editor shows the real reach for the chosen permission: off in Settings; not for this role; ordinary runs and a goal's research turns (Read-only, Default); or only a goal's research turns (a permission that can change files, which is what the research template's Auto decide is).
9. The team proposal from a document (0024) suggests Allow file edits for a role whose template has it (writing, marketing, organizing, development); it still only suggests.

## Consequences

- One place to add or change a role. Tests (`test/role-presets.test.js`) check the table against the server's card kinds, the role list in four languages, the narrow template words, the narrow/broad research split, the web reach, the card warning (current owner, current goal only), the API defaults and the team proposal's suggestion.
- Nothing new is stored: agents keep `permission` and `skills` as before, so undoing this is removing the module and the two screen parts.
- Not covered: the lead's plan prompt doesn't see the templates, so mismatches are only warned about after planning; templates for design, data or other roles don't exist yet; the warning looks at the saved permission, not at a run that goal mode makes read-only for that turn. The template values (especially Allow file edits for writing, marketing and development) are a starting point for the user to confirm.
