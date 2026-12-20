# Third-party notices

Office Crew bundles the following third-party code. Each keeps its own license.

| Component | Version | License | Files |
|---|---|---|---|
| [Preact](https://github.com/preactjs/preact) (incl. preact/hooks) | 10.29.8 | MIT | `public/vendor/preact.mjs`, `public/vendor/preact-hooks.mjs`, `public/vendor/LICENSE-preact.txt` |
| [htm](https://github.com/developit/htm) | 3.1.1 | Apache-2.0 | `public/vendor/htm.mjs`, `public/vendor/LICENSE-htm.txt` |

The desktop installers (decision 0055) also include [Electron](https://github.com/electron/electron) (MIT), which bundles Chromium, Node.js and their dependencies under their own licenses. The installed app keeps them as `LICENSE.electron.txt` and `LICENSES.chromium.html` next to the program. Electron and [electron-builder](https://github.com/electron-userland/electron-builder) (MIT) are build tools pinned in `desktop/package.json`; they aren't used when running from source.

Office Crew launches AI command-line tools that you install and sign in to yourself (Claude Code, Codex CLI, Gemini CLI, Hermes Agent, and any ACP-compatible agent you add). Those tools are not bundled and are governed by their own licenses and terms of service. Product names are trademarks of their respective owners; Office Crew is not affiliated with or endorsed by them.
