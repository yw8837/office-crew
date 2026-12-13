# 0048: Residents can be kept outside the village while they rest

- Status: Accepted
- Date: 2026-12-13
- Related: [0020](0020-flow-stage-default-picture.md) (the village is the Large office view)

## Context

With many agents the village gets crowded: name tags and characters overlap, and the ones working now are hard to see. Most of the crowd is residents who are resting at home. The user wants to send those residents out of the village and have them come back only when they have work, with no extra AI calls.

## Options

- Hide every resting resident. Changes the picture for everyone, and some users like seeing the whole team at home.
- Shrink or fade resting residents. Still takes space, and tags still collide.
- A per-agent switch, off by default: a resident marked "outside" is not in the village while resting and walks in through the door when it has work.

## Decision

1. **One setting**: `settings.villageOut`, a list of agent ids. The server keeps only ids of agents that exist, without repeats; anything that is not a list becomes an empty list. Deleting an agent removes its id. The default (missing or empty) keeps everyone in the village. The screen changes one resident at a time (`POST /api/village-out` with `{ id, out }`), and the server edits the current list, so two quick switches don't undo each other. A hand-edited value that is not a list is treated as empty.
2. **Where to switch it**: the right-click menu of a resident in the village or office picture, and a switch in the agent editor (saved at once, not with the editor's Save).
3. **In the picture** (`public/js/office/outside.js`, no DOM): an outside resident is out while idle, offline, or resting after done. Then it has no character, name tag or bubble. When it starts work (thinking, tools, reading and the rest), waits for approval, errors, is paused, is called to a meeting or a meeting errand, or gets a helper (subagent), it appears at the door and walks to its desk. When it rests again it waits 3 seconds (so a short flicker doesn't send it back and forth), says a short goodbye, walks to the door and disappears, like a helper leaving. With reduced motion it appears and disappears without walking.
4. **Houses** keep their plots in agent order; only an outside resident's plot becomes a tree, so sending one resident out doesn't move anyone else's house. Every resident keeps a desk. Switching rebuilds the scene, as changing the agent list already does.
5. **Handoffs**: papers for a hidden resident go to its desk; papers from a hidden resident fly from its desk, without it walking unseen.
6. **"n outside"** in the top-left corner of the picture (hidden at 0) lists who is outside now. A name selects that resident; **Keep in the village** turns the switch off. It is reachable by keyboard and closes with Esc; after **Keep in the village**, focus moves to the next row, then to the toggle, then to the picture.
7. Auto framing already ignores hidden residents.

## Consequences

- The village shows only who is working plus whoever the user keeps inside. No AI call, server work or data beyond one small list.
- The setting is per agent, not per session or team: it applies in every session.
- Not covered: the flow stage (split view) and the chat side cards still show every agent; the external CLI watch view has no switch.
