# 0053: Public model scores and prices are opt-in, and only suggest or record

- Status: Accepted
- Date: 2026-12-17
- Related: [0001](0001-no-runtime-dependencies.md) (built-in modules only), [0022](0022-goal-mode-records-and-block-allow-list.md) (the assignment record), [0026](0026-usage-breakdown-limit-cap-and-lean-profile.md) (weighted tokens), [0046](0046-team-layers-and-goal-team-proposal.md) (layer table), [0052](0052-card-level-routing.md) (record only), `server/benchmarks.js`, `server/providers/openai.js` (`setModelsHook`), `server/usage.js` (`byModel`, `benchStats`), `public/js/views/routing.js` (`ModelScoresCard`)

## Context

Auto routing picks models by role, profile, layer table and a tier guessed from the model name. Public data could help pick a cheaper model of the same quality: OpenRouter's model list (`GET https://openrouter.ai/api/v1/models`, no key needed) has prices, context sizes and a `benchmarks` field (Artificial Analysis and Design Arena numbers), and the LMArena leaderboard is published on Hugging Face as a CC BY 4.0 dataset that the datasets-server JSON API serves without parquet.

Using it means the app would, for the first time, reach an address the user didn't configure. Until now the README promised that the server only talks to configured API endpoints and local model servers. There are also open questions:

- OpenRouter's terms (section 7.5) forbid "scraping or copying" information from the site and services, and section 12 limits use of its "Materials". Whether calling the documented public API from an installed app counts as scraping isn't stated anywhere we found. We could not settle this and have not asked OpenRouter.
- The redistribution terms of the `benchmarks` field's original sources (Artificial Analysis, Design Arena) weren't checked. We only show the numbers in the app; we don't republish them.
- Hugging Face datasets-server rate limits and the arena.ai site terms weren't checked. datasets-server returned a 504 after about three minutes once in five tries during research.
- API prices are not subscription limits. There is no evidence that a model half the API price uses half as much of a CLI subscription limit.
- Arena scores are human preference votes, not "changed the files and passed the criteria".

## Options

1. Fetch daily and let auto routing use the scores directly. Rejected: breaks the outbound promise silently, and changes routing on a signal we haven't measured against our own work (the mistake 0052 avoided with record only).
2. Do nothing.
3. Opt-in fetching, used only for labels, a suggestion the user must accept, and a record-only comparison. Also offer a mode that adds no new request at all.

## Decision

Option 3.

- **Setting `benchFetch`** (routing screen, card "Public model scores and prices"): `off` (default), `key`, `daily`. With `off` nothing is fetched and cached data isn't used; a test counts zero calls of the injected fetch.
  - `key`: no new outbound request. When the user has an OpenRouter API profile with a key, `server/providers/openai.js` already calls `<base>/models` for the model list; that response (body and base URL only, never the key or headers) is passed to the scores module, which keeps prices and scores. Only for host `openrouter.ai`. No leaderboard.
  - `daily`: at app start and then whenever 24 hours have passed since the last try (checked hourly, a failed try counts), the server fetches `https://openrouter.ai/api/v1/models` once and `https://datasets-server.huggingface.co/filter` for dataset `lmarena-ai/leaderboard-dataset`, config `text_style_control`, split `latest`, categories `overall` and `coding`, 100 rows per page, at most 6 pages per category. Turning it on triggers the same check. "Download now" works only in `daily` and at most every 15 seconds. The test app doesn't start the timer.
- **Requests** use plain `GET` with `Accept: application/json`, `credentials: 'omit'`, `redirect: 'error'`, no `Authorization`, no cookies, no body, and Node's default user agent. Time limits 10 s (OpenRouter) and 20 s (per leaderboard page); size caps 3 MB and 512 KB, checked on `Content-Length` and while reading. What is sent is the request line itself: the IP address and time of the request reach OpenRouter and Hugging Face.
- **Stored data**: `<data folder>/benchmarks/openrouter.json`, `arena.json`, `state.json`. Only ids, short names (80 characters, letters, digits and ` ._()/:-`), prices per million tokens, context size, numeric `benchmarks` values and leaderboard numbers. Descriptions and other text are dropped. OpenRouter ids with `:` (`:batch`, `:free`) are dropped so a half-price batch entry can't replace the main one.
- **Failure**: any error (network, timeout, non-2xx, too big, not JSON) keeps the previous file and stores a short code (`net`, `http 504`, `size`, `format`) that the card shows as one quiet line. A leaderboard category is replaced only when all of its pages succeed. Turning `daily` off (settings call) or closing the app aborts a download in progress: the request is cancelled through an `AbortController` combined with the time limit, no further page is requested, and no data file is written. The test app's `createApp` default fetch, and any `createApp` run with `OFFICE_CREW_FAKE_ONLY` set, throws instead of reaching the internet. Data older than 14 days is still shown, with a warning, but not used for suggestions or the record-only comparison.
- **Name matching** (`matchKey`): lowercase; a trailing `(effort)` is split off only when it is one of the app's effort words (`EFFORT_ORDER`), otherwise it stays in the name and won't match; `[1m]` dropped; names with `:` rejected; the `vendor/` prefix dropped; a trailing `-YYYYMMDD` date dropped; `.`, `_`, `-` and spaces become one space. Only identical keys pair; there is no fuzzy matching. If two OpenRouter ids from different vendors give the same key, the price is unknown. Claude aliases use the model id the app last saw them resolve to. Unmatched means "unknown" on screen, and the matched names are shown so a wrong pair can be spotted. For a leaderboard score the row with the same effort is used; when there is none, the highest-rated row, labelled with its effort.
- **Suggestion** (`scoreLayers`, shown under "Value suggestion"): starts from the saved layer table, or from the layer suggestion of 0046 when none is saved. In each layer cell it only considers models of the same AI that are in the current model list. It replaces the model with the cheapest one that is cheaper with a statistically tied or better score (its `rating_upper` ≥ the current `rating_lower`), or the same price or cheaper with a clearly better score (its `rating_lower` > the current `rating_upper`). Price is input plus output per million tokens. Layers that handle build or review use the `coding` category, others `overall`. Effort stays, moved to the nearest effort the new model accepts. A cell whose current model has no price or score stays as it is. Nothing changes until the user presses "Accept into the layer table" and confirms, which saves the table with the normal settings call.
- **Record only** (`benchUse`: `show` by default, or `shadow`): only when a layer table is saved and data is fresh, each auto-routed turn (not phase turns) also works out what the suggested table would have picked and writes `route.bench = { would, same }` in the assignment record. The model that runs is never changed by this; `resolveRoute` is not modified. Counts go to `usage.benchStats` (`since`, `seen`, `differ`). The reason codes are unchanged.
- **My use** (no outbound data): usage events now also add to `usage.byModel['<provider>|<model>']` (calls, tokens, weighted tokens as in 0026). The table shows calls and weighted tokens per call per model, marked as a small sample under 20 calls. It counts from this change on. Turning it into limit percentages isn't done.
- **Prompts**: none of this data is put in any prompt. The record-only field holds only the app's own model ids. A test runs an auto-routed turn with the data present and checks that the fake CLI's prompt and system text contain none of it.
- The card shows the sources (LMArena leaderboard dataset, CC BY 4.0; OpenRouter model list), that OpenRouter's terms are unclear on automatic download, and that API prices aren't subscription limits.

## Consequences

- The README's outbound promise, `SECURITY.md` and the contributing checklist now name this optional feature. A test fails when server code gains a hard-coded outside address outside an allowed list.
- With `daily` on, each installed app calls OpenRouter and Hugging Face once a day. Whether OpenRouter is fine with that is for a person to decide; `key` mode exists so a user can avoid the question.
- The quality of suggestions is unknown until record-only statistics exist. Letting routing follow the scores directly would need a new decision.
- Not covered: whether Node's `fetch` follows the system proxy and private certificates on corporate networks (not checked), the leaderboard's `webdev` and agent categories, long-input price tiers (`pricing.overrides`), models available only through API profiles other than OpenRouter (their prices come only if OpenRouter lists the same name), and converting tokens to limit percentages.
- Open questions, not settled:
  - In `key` mode the stored list is whatever OpenRouter's `/models` returned for that key. If OpenRouter includes ids only that account can see, they are stored in `benchmarks/openrouter.json` like the public ones (ids and numbers only, never the key). We haven't checked whether the keyed response differs from the public one.
  - The record-only `same` compares the suggested pick with the base auto-routing pick, before card level routing (0052) adjusts it. When level routing changed the model that ran, `same` and the `differ` count don't describe that model.
- To undo: set `benchFetch` to `off` (cached files stay in `benchmarks/` and can be deleted), or remove `server/benchmarks.js`, the hook in `openai.js`, the routes and the card.
