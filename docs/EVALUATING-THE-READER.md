# Evaluating the contract reader

`npm run eval:reader` runs the readers on your own labelled captures and prints accuracy, speed and cost per
engine/model, so you can pick the model that is good enough and cheap enough. It also writes the table to
`eval-results/<date>.md` (git-ignored).

**Label a capture.** With *Store captures* on, the app keeps each read in its captures folder
(`%APPDATA%\BCA\captures`) as `<id>.png`. Next to one, create `<id>.label.json` with the true values
(use `null` for a field the screen does not show). Labelled captures are never pruned:

```json
{
  "title": "Covalex Shipping: Local Delivery",
  "reward": 184250,
  "maxBoxSize": 16,
  "objectives": [{ "commodity": "Agricium", "scuTotal": 64, "destination": "Seraphim Station" }]
}
```

`destination` is a location name (matched the way the app matches it); `destinationId` takes a reference-data id
instead. An objective may add `"pickups": [{ "location": "Port Tressler", "scu": 40 }, { "location": "Everus Harbor" }]`
(or `locationId`); leave it out and its pickups are not scored. A name several locations share, such as
"Stanton Gateway" (Nyx and Pyro), needs the id (`"locationId": "stanton-gateway-pyro"`). Every place must be read
(order aside), and an amount is compared only when the label gives one. Objectives are compared in the order they are listed. Captures and labels are your data: keep them out of git.

**Run it.**

```
npm run eval:reader -- --engines claude,paddle --models claude-opus-5-5,claude-haiku-5-5
```

- `--engines`: `claude`, `openai`, `paddle` (default `paddle`: local and free). `--models`: `claude-*` models go to
  the Claude engine (default `claude-opus-5-5`), any other name to the OpenAI engine. `--dir` picks another captures folder.
- Keys come from `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` (keys saved in the app are encrypted for the app and not used here).
  A Claude key not scoped to a workspace also needs `ANTHROPIC_WORKSPACE_ID` (in the app: Settings › Claude workspace ID).
- Each engine reads each capture on its own, with no fallback, so a failed read counts against that engine.
- After the totals, every capture is listed with each labelled field as `ok` or `MISS` and what was read instead.

**Cost.** Every capture is one paid API call per Claude/OpenAI model (the run prints how many before it starts), so
20 captures on 2 models is 40 calls. The Claude cost column is computed from the response token usage with the price
table in `src/core/reader/evalScore.ts` (a few cents at most per read on Opus, far less on Haiku); a model missing
from the table, and OpenAI, show `n/a`. PaddleOCR is local and free.
