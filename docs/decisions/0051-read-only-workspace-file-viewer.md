# 0051: A session's work folder can be browsed and previewed, read-only, from the session screen

- Status: Accepted
- Date: 2026-12-13
- Related: [0025](0025-goal-report-and-evidence.md) (the report's changed files, shown on top), [0029](0029-browser-tool-as-a-built-in-connector.md) (the right-panel tab and image routes this follows), `server/files.js` (`splitRel`, `resolveIn`, `listDir`, `preview`, `rawImage`, `recentFiles`, `isSecretFile`, `filesRoute`), `server/index.js` (route registration), `public/js/views/files.js` (`FilesTab`), `public/js/views/session.js` (`RightPanel`), `public/js/api.js` (`fileUrl`), `public/css/browser.css`, `test/file-viewer.test.js`

## Context

Agents write files into the session's work folder, but the app only showed what they said they did. To look at the result, the user had to open the folder in the file manager (**Open in file manager**) and an editor. A read-only look inside the app is enough for most checks (a report, a changed source file, a picture) and keeps the user next to the conversation.

Showing files from the local disk in a web page is a security boundary: the server must not become a way to read other folders, and secrets in the folder shouldn't appear on screen by accident.

## Options

1. Keep **Open in file manager** only. Nothing new to protect, but the user leaves the app for every look.
2. A read-only viewer of the session's work folder over the existing token-protected API: a tree loaded one folder at a time, a preview for text, markdown and images, no write or delete.
3. As 2 with editing. Rejected: edits by hand would race the agents' edits and need conflict handling; agents already edit.

## Decision

Option 2.

- **Where**: a **Files** tab in the session's right panel (next to the flow map). It shows the work folder as a tree. Folders load when opened. `.git` and `node_modules` are marked "Collapsed" and can still be opened. A link that points outside the folder is shown greyed out with "Outside link" and can't be opened. A file whose name looks like a secret is marked "Secret".
- **Which folder**: the session's work folder chosen the same way as for a run (the session's folder, else the default folder in the settings, else the session's own workspace), but never created by looking. A folder that doesn't exist yet gives an empty list with a note.
- **API** (`filesRoute`; the 127.0.0.1-only server's `Host`/`Origin` checks and token apply as for every `/api` request): `GET /api/sessions/:id/files?path=` (one folder; at the top also the recent changed files), `GET /api/sessions/:id/files/preview?path=` (preview), `GET /api/sessions/:id/files/raw?path=` (image bytes). There is no write, rename or delete route.
- **Paths**: only a path relative to the work folder. Refused with 400: a NUL, an absolute path (`/…`, `\…`, a drive letter, a UNC path), any `..` part, and on Windows a part with `:` (alternate data streams). The path is then resolved to its real path (links, junctions and Windows short names resolved by the OS) and refused with 403 when it's outside the work folder's real path, so a link or junction inside the folder can't reach another folder, including another session's folder. A path is always taken against the session in the URL; there is no way to name another session's folder.
- **Preview**: markdown (`.md`, `.markdown`, `.mdx`) is drawn by the app's own safe markdown renderer (everything escaped, only the tags it makes). Other text is shown as plain text. A text file over 256 KB shows its first 256 KB, with a note; a character cut at that point is dropped. A file with a NUL in its first 8,000 bytes, or with many bytes that aren't UTF-8, is "No preview". PNG, JPEG, GIF, WebP and SVG are shown with `<img>` (an SVG in an `<img>` doesn't run scripts) from the raw route, which only serves those extensions up to 8 MB, with the type from the extension, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` (so opening the URL directly doesn't run an SVG's script either). A folder lists at most 500 entries and says how many more there are.
- **Secrets**: files whose names look like secrets (`.env` and `.env.*` except `.example`, `.sample`, `.template`, `.dist`; `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `*.kdbx`, `*.ppk`, `*.asc`, `*.gpg`; `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`; `.npmrc`, `.yarnrc.yml`, `.pypirc`, `.netrc`, `.git-credentials`, `.htpasswd`, `.pgpass`; `credentials*`, `secret*`/`secrets*` with one extension) appear in the list but their content is never read or sent: the preview says it looks like a file with secrets and to open it in the file manager if needed. Both the requested name and the real file's name are checked, so a link named `notes.txt` that points to `.env` in the folder is hidden too. There is no button to show the content anyway (decided here: the rule that secrets stay out of the UI wins over convenience; it can be added later as an explicit, per-file choice).
- **Recent changes on top**: when the session has a goal report (0025) with its list of changed files from git, the top of the tab lists them ("Files agents changed recently", at most 50 and how many more). Each one that resolves to a file inside the work folder now can be clicked to preview.

## Consequences

- The user can read what agents wrote without leaving the session, and the server gains no write path.
- Not covered: a hard link inside the folder to a secret file under another name shows its content (a hard link has no target to resolve); secret detection is by name only, so a secret in `config.json` is shown; the 8 MB image limit and the 256 KB text limit are fixed; the tree doesn't refresh by itself while agents work (the **Refresh** button reloads it); the recent list uses git's paths, which are relative to the top of the repository, so when the work folder is a subfolder of a repository those entries can't be opened; files of a goal that ran in another folder than the session's current one are not shown.
- Not covered by tests: a file link (not a folder junction), inside or outside the folder, including the link-to-`.env` case above, because making one needs extra rights on Windows; it goes through the same real-path and real-name checks as the folder junctions, which are tested on every system.
- Checked with `test/file-viewer.test.js` (a temporary data folder and work folders, no AI): reading inside, refusing `..`, absolute paths and links or junctions that lead out, another session's folder, cutting a large file, hiding secrets, binary files, image headers, the recent list, the token and `Origin` checks, and that no write method exists. Each protection was removed once by hand to see the test fail. Screens checked in a browser on a test app (not port 4317).
- To undo: drop the `filesRoute` call in `server/index.js` and the **Files** tab in `RightPanel`; nothing is stored.
