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

1. **One setting**: `settings.villageOut`, a list of agent ids. The server keeps only ids of agents that exist, without repeats; anything that is not a list becomes an empty list. Deleting an agent removes its id. The default (missing or empty) keeps everyone in the village.
2. **Where to switch it**: the right-click menu of a resident in the village or office picture, and a switch in the agent editor (saved at once, not with the editor's Save).
3. **In the picture** (`public/js/office/outside.js`, no DOM): an outside resident is out while idle, offline, or resting after done. Then it has no character, name tag or bubble. When it starts work (thinking, tools, reading and the rest), waits for approval, errors, is paused, or is called to a meeting or a meeting errand, it appears at the door and walks to its desk. When it rests again it waits 3 seconds (so a short flicker doesn't send it back and forth), says a short goodbye, walks to the door and disappears, like a helper leaving. With reduced motion it appears and disappears without walking.
4. **Houses** go only to residents inside the village; an outside resident's house plot becomes a tree. Every resident keeps a desk. Switching rebuilds the scene, as changing the agent list already does.
5. **"n outside"** in the top-left corner of the picture (hidden at 0) lists who is outside now. A name selects that resident; **Keep in the village** turns the switch off. It is reachable by keyboard and closes with Esc.
6. Auto framing already ignores hidden residents.

## Consequences

- The village shows only who is working plus whoever the user keeps inside. No AI call, server work or data beyond one small list.
- The setting is per agent, not per session or team: it applies in every session.
- Not covered: the flow stage (split view) and the chat side cards still show every agent; the external CLI watch view has no switch; an outside resident that receives a handoff while hidden gets the papers on its desk instead of in person.
