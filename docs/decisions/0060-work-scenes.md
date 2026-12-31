# 0060: The default office picture shows the working step as a scene

- Status: Accepted
- Date: 2026-12-29
- Related: [0001](0001-no-runtime-dependencies.md) (no runtime dependencies, no build step), [0020](0020-flow-stage-default-picture.md) (flow stage), [0048](0048-residents-outside-the-village.md) (agents outside the village), `public/js/scene-view.js`, `public/js/views/scenes.js`, `public/css/stage.css`, `test/workshop.test.js`

## Context

The default office skin, the isometric Crew Village, looked empty while the team worked: small figures far apart on a large map, and nothing in the picture said what kind of work was going on. The owner asked for a picture that shows the work at a glance: research, a meeting, a review.

A first version, never released, drew a cutaway building in pixel art with a small Rust engine compiled to WebAssembly. The owner saw it and found it no clearer. What makes work readable is text: the file being edited, the words being searched, what was just said, which criterion passed. A pixel buffer can't draw that text, so the engine could only show small figures and icons. The owner then chose between two mock-ups, animated scenes and a group chat, picked the scenes, and asked to remove the Rust engine.

## Options

- Keep the Rust pixel workshop: rejected after it was seen.
- A group-chat view of the work: clear, but the conversation under the picture already is one.
- **One large scene for the step that is working, drawn with the app's own characters and real text.** Chosen.

## Decision

1. **One scene at a time.** Step pills on top show every step and which one is working. Under them is a scene for that step:
   - **Research:** a search bar with what is being looked up, and a board where the things already read are pinned.
   - **Meeting:** the people at a table, the last finished line in a speech bubble, three dots over people who are writing, and the conclusion as a card.
   - **Building** (and any other work): a desk for each person with a card that shows the state and the last three actions. A running command makes the card look like a terminal.
   - **Checking:** the goal's criteria as a checklist. While the check runs every criterion reads "checking", because the verdicts are written when the check ends; then they appear together. A stamp appears only when this round's check has ended, every criterion passed and nothing you asked to keep was broken; while a new round hasn't been judged yet, the earlier verdicts are not shown.
   - A step made of work cards uses the cards' kind: all research cards give the research scene, all checking cards the checking scene, anything else the building scene. A meeting step that was sent back for one person to fix is a building scene, and a meeting that was opened again shows only what was said after the old conclusion.
   - **Between runs:** the team stands in a row. A run that ended well gets a stamp with its real end word, so work that ended without a review isn't stamped "passed".
   A band at the top repeats why work is not moving: your turn, a usage limit, an error, a lost connection.
2. **Only real records are shown.** `scene-view.js` has no DOM and builds a scene from the flow stage's model (`stageModel`) and the session's messages: tool calls (a file's name without its folders, the first line of a search or a command), the first line of finished meeting messages (text still being written, or cut off by an error or a stop, is not shown), and the criteria verdicts. Sub-agent tool calls are left out. A card is a large, visible place, so that one line is cleaned once more before it is shown: a command wrapped in a shell (`bash -lc "…"`) shows the inner command, absolute paths keep only their last name (in a search pattern only drive and home paths, because `/api/users` there is not a folder), a web address loses its account part and everything after `?` or `#`, and anything shaped like a key or a password (a `Bearer` value, values of names such as `DB_PASSWORD=` or `--token`, known key prefixes, long opaque strings) is replaced by dots. Long file names, function names and git commit ids stay readable. This is a display safeguard, not a guarantee: a secret in an unusual shape can still show, exactly as it does in the conversation below. When there is no record, a card shows the state and nothing else.
3. **Drawn with HTML, SVG and CSS.** The characters are the same rig the other skins use (`buildRig`) with its state poses. Movement is CSS animation; there is no drawing loop. Repeating animations are only in `public/css/scene.css`, which applies when the picture is large; the always-visible track (`stage.css`) has none. Sizes are in `em` and container units, so the scene scales with the picture. In a short picture (the split view, a small window) the scene changes its layout instead of cutting things off: the work card sits beside the person, a speech bubble and the conclusion take one line, and a long checklist uses two columns.
4. **No engine.** `engine/`, the `.wasm` file, its MIME type and the `'wasm-unsafe-eval'` source are gone, and the content security policy is what it was in 1.6.1. A test checks that no engine folder or `.wasm` file exists and that the policy allows no `eval` of any kind.
5. **It is the default, once.** New data folders start with it, and a folder whose skin was still the old default moves to it one time. Another chosen skin isn't touched, and choosing Crew Village again sticks. The skin keeps the id `workshop` and the name Crew Workshop.
6. **Motion settings.** "Light" turns off the decorative movement; reduced motion and "static" turn off all of it. States stay visible as poses, marks and text.

## Consequences

- The scene shows in the large office view, and in the split view when the picture is at least 240 px tall. Below that the flow stage track is shown, as before.
- A scene shows at most four people (three when checking, eight in a meeting or between runs). The others are counted as "+N", with their names in the tooltip and for screen readers.
- Only the working step has a scene. Parallel steps and work in other steps are visible in the step pills and in the flow stage, not here.
- "Out of the village" (0048) has no effect in the workshop: it shows only the people in the session.
- The village, its custom homes and the other skins still work.
- A window that watches a session from another window still draws the village for this skin.
