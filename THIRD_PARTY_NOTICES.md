# Third-Party Notices

## SuperCargo

BCA adapts portions of SuperCargo, used under the MIT License.

### Files adapted from SuperCargo

<!-- Filled in by later tasks: one line per adapted file. -->
- `data/reference/locations.json` — from SuperCargo `data/uex/locations.json` (upstream data: UEXcorp, https://uexcorp.space)
- `data/reference/ships.json` — from SuperCargo `data/uex/ships.json` (upstream data: UEXcorp, https://uexcorp.space)
- `data/reference/commodities.json` — from SuperCargo `data/uex/commodities.json` (upstream data: UEXcorp, https://uexcorp.space)
- `src/core/data/reference.ts` and `src/core/data/load.ts` — data shapes and city list adapted from SuperCargo `src/shared/uexMap.ts` and `src/renderer/src/state/route.ts`
- `src/core/data/match.ts` — `normalize`, `similarity` and the match loop adapted from SuperCargo `src/shared/fuzzy.ts`
- `src/core/plan/boxes.ts` — `splitIntoBoxes` adapted from SuperCargo `src/shared/box.ts` (`calculateBoxes`)
- `src/core/plan/travel.ts` — `travelMatrix` adapted from SuperCargo `src/renderer/src/state/route.ts` (`buildDistMatrix`, `gatewaysBySystem`, `groupCost`)
- `src/core/plan/route.ts` — `solveRoute` adapted from SuperCargo `src/shared/route.ts` (`solveExact`, `greedyFrom`, `localSearch`, `planManual`)
- `src/core/log/parser.ts` — adapted from SuperCargo `src/main/logParser.ts`
- `src/core/log/markerResolve.ts` — `locationAt` (marker Z join) and `soleMarker` (single-slot rule) adapted from SuperCargo `src/shared/markerResolve.ts` (`locationByZ`, `resolvePickups`, `pickupFill`)
- `src/core/log/title.ts` — adapted from SuperCargo `src/shared/contract.ts` (`cleanTitle`, `hasBlueprintMarker`, `parseContractTitle`, `isHaulingContract`)
- `src/main/logWatcher.ts` — adapted from SuperCargo `src/main/logWatcher.ts`
- `src/main/installDetect.ts` — adapted from SuperCargo `src/main/installDetect.ts`

### SuperCargo license

MIT License

Copyright (c) 2026 Travis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
