# Multi-crew: crewmates share the cargo and hold view — design proposal

Date: 2026-12-16 (revised the same day: crewmates are external, so the first step goes through a relay). Status:
**proposal**, nothing built, awaiting the owner's answers in §6. Each rule is
tagged **[owner]** (the owner decided it) or **[call]** (the designer's call, open to correction).

Builds on, and does not redo: [cargo marks](2026-12-03-cargo-marks-design.md) (0.3.9) and the
[in-game overlay](2026-12-03-overlay-design.md) (held stop, shared camera). Prior art:
[research](../../research/2026-11-26-prior-art.md). Multi-crew was a v1 non-goal and a "later" item in the
[BCA design](2026-11-26-bca-design.md) §9.

## 1. Why

In Star Citizen, hauling in a big ship is often a crew job: one player flies, others tractor-beam boxes from the
freight elevator into the hold. Today only the owner of the BCA PC (and their own tablet) sees where each box goes.
A crewmate loading the same hold has to be told by voice, box by box. The goal is that a crewmate sees the same
hold plan — box colours by destination, 2-letter cargo marks, the stop being worked — on their own screen.

## 2. What exists today (read from the code, 0.3.18)

- **One state, many screens.** All state lives in the main process; every screen (PC windows, the overlay, LAN
  tablets) is an equal WebSocket client receiving `snapshot`, `view`, `overlay`, `connections` and `status`
  messages (`src/shared/protocol.ts`, `src/main/server.ts`). A crewmate's screen is "one more client" in this model.
- **The shared view** (`src/main/viewStore.ts`): camera direction, held stop, arrived-since. Already one value for
  every screen.
- **Cargo marks are derived, not stored** (`src/core/model/commodityCodes.ts`): the same `state.contracts` gives the
  same marks on any client. A crewmate who receives the contracts gets the same marks with no protocol change.
- **Access is all-or-nothing.** A LAN device is authorised by one shared pairing token (`authorizedBy`): once paired
  it may send every `ClientMsg` that is not PC-only (commands, batches, undo, archive, settings like costs). There is
  no read-only role.
- **Reach is LAN-only by design.** The listener advertises a private IPv4 address (`pickLanAddress`) and the local
  CA issues certificates only for 10/8, 172.16/12, 192.168/16 and loopback (`src/main/tls.ts`). The Host check
  (`hostAndOriginOk`) accepts any of this PC's own IPv4 addresses, and `mustUpgrade` already leaves an address the
  certificate cannot cover (its comment names Tailscale) on plain HTTP. So a device on an overlay network can reach
  BCA today over HTTP; a crewmate on the open internet cannot, and should not by port forwarding (§4.2).
- **The game log already names crew events, and BCA drops them.** `src/core/log/parser.ts` parses `MissionShared`
  (a contract shared *to* this player, with the owner's id), `PlayerJoined` / `PlayerLeft` (someone joined or left a
  contract of this player's, with their player id) and the login identity (geid, handle). `toCommands` ignores
  `kind: 'share'` today.

## 3. Prior art: SuperCargo Crew Mode (MIT, read 2026-12-16 at `665622d`)

`src/main/crew.ts`, ~160 lines, "one row per crew, leader writes, members watch":

- A hosted Supabase project. The leader inserts a row in `crew_sessions` under a random 8-character code (no
  look-alike characters) and publishes a full `CrewSnapshot` (manifest, ship, modules, placed boxes, loading step,
  app version, grid-data hash) with a rising `rev` on each change, debounced.
- Members join with the code, subscribe to the row's updates (Postgres changes over Supabase Realtime), fetch the
  row once to catch up, and drop any snapshot not newer than the last `rev`. Presence on the same channel lists who
  is connected (name + leader / member).
- A member's own run is parked while in a crew; the renderer locks every editing action (`crewLock`). A member's
  overlay mirrors the leader's run. Ending the crew deletes the row.
- Costs carried by that design: a third-party backend and its key shipped in the app, a public table anyone with the
  key can write to, and snapshots of the leader's run stored on someone else's server.

BCA did not bring this over: BCA has no backend and no account, and its anti-goal list rules out silent data
leaving the PC.

## 4. Options

The problem has two independent halves: **who may see what** (a role) and **how a crewmate's screen reaches the
host** (a transport). The role is needed by every transport, so it comes first.

### 4.1 The role: a read-only crew guest [call]

A new kind of connection, **crew guest**, next to this PC's windows and paired LAN devices:

- **Own credential.** A separate crew code / token, never the pairing token, rotatable and revocable on its own
  ("END CREW" kills it for every guest). A guest is never promoted to a paired device.
- **Read-only.** A guest receives and never sends: nothing a guest does changes the host's run. [call: a later
  "loader" permission could allow ticking boxes, §7]
- **An allow-listed projection, not the snapshot.** A guest gets `crewSnapshot(state, plan, view)`: contracts
  (commodity, SCU, pickup / drop-off), the plan's stops and hold boxes with placements, `locationColors`, ship, held
  stop and current / next location. **Never**: settings (the log path holds the Windows user name), parse warnings
  (raw log lines carry handles and ids), the read queue and captures, pairing / LAN / firewall status, update status,
  history and earnings, `connections`. [call: whether rewards are shown is the owner's, §6]
- **The same client, a guest mode.** Hold, Manifest and Route render from the projection as today, with every edit
  control hidden. Cargo marks and destination chips work unchanged because they are derived from contracts.

### 4.2 The transport

The owner's crewmates play from **other houses** [owner, 2026-12-16]: anything that only works on one network is out.

| | Transport | Trade-off |
|---|---|---|
| Rejected | **Same network / overlay VPN** (a guest opens the host's LAN address; Tailscale, ZeroTier). | Does not reach an external crewmate without asking every player to install and sign in to a VPN. Ruled out by the owner. |
| Rejected | **Port forwarding** the host's BCA to the internet. | The server is built for a trusted LAN (cookie pairing, Host allowlist, CA scoped to private ranges). Exposing it invites scans and brute force, and asks players to change their router. |
| **Chosen [call]** | **A relay.** A small hosted WebSocket service. The host's BCA dials **out** and publishes the guest projection under a crew code; crewmates dial out and subscribe. | No router, firewall or VPN on either side: both ends only make an outbound HTTPS connection. BCA gains a service to run (cost and limits in §5.2). The relay must not be able to read or keep the run (§5.3). |
| **Viable alternative** | **Peer to peer** (WebRTC data channel), with signalling through the same small service. | Snapshots go straight from host to guest. Still needs a server for signalling and, for a share of connections, a relay path (§4.2.2). More moving parts in BCA. |
| Not enough alone | Share a static snapshot (a link or a file). | Stale after the first box; not what loading together needs. |

#### 4.2.1 Does a Cloudflare relay scale? [researched 2026-12-16]

- **Scale here means cost** [owner]: no hosting bill, ever. See §5.2 for how that is guaranteed.
- **One Durable Object per crew room.** Each crew is its own small object; Cloudflare runs as many as there are
  crews, with no limit on the number of objects
  ([limits](https://developers.cloudflare.com/durable-objects/platform/limits)). Crews never share a bottleneck.
- **Per room, the load is far below the limits.** One object takes about 1,000 requests per second (soft limit) and
  messages up to 32 MiB. A crew room sees a few snapshots a minute of tens of kilobytes, fanned out to 1–10 guests.
- **The real ceiling is the plan's daily quota.** The free plan has daily request and duration allowances (check the
  [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing) page when building); WebSocket
  hibernation keeps idle rooms from counting duration. The owner wants no hosting cost at all, so BCA stays on the
  Free plan and outgrowing it is handled by spending less (§5.2), not by paying.
- Conclusion: for BCA's scale (a handful of crews at a time, or hundreds), the relay is not the limit.

#### 4.2.2 Peer to peer: what it really takes

WebRTC data channels do work between two homes, and between a home and a phone, but "peer to peer" never means "no
server":

- **Signalling.** The two sides must swap connection offers before they can talk. Something both can reach has to
  carry those few messages: the same Worker, with much less traffic than a relay. (Copy-pasting offers by hand
  works, but no player would do it.)
- **STUN** tells each side its public address. Free (e.g. Cloudflare's `stun.cloudflare.com`, free and unlimited).
- **A relay path for the connections that cannot go direct.** Behind strict or carrier-grade NAT (most mobile data,
  some ISPs) the direct path fails. Published figures: about 78–85 % of WebRTC connections go direct; for mobile to
  home, estimates range from 55 to 95 %, so plan for 25–35 % relayed
  ([summary of sources](https://sover-docs.pages.dev/annex-webrtc-p2p-direct-connection-rates-mobile-home-nat)).
  Those need TURN (Cloudflare TURN: the first 1,000 GB free, then $0.05 / GB
  ([FAQ](https://developers.cloudflare.com/realtime/turn/faq/))) or a fallback through the room itself.
- **Cost in BCA.** Node (the main process) has no WebRTC: it needs a native module (`node-datachannel`) or a
  hidden renderer window as the host end. The host sends to each guest separately (fine for a crew). Connection
  failures are harder to diagnose than one WebSocket.

So P2P **moves** the snapshots off the server but keeps a server, and the data here is small. It is worth it if the
owner prefers no third party carrying the run at all; with end-to-end encryption (§5.3) the relay already cannot
read it.

**Hybrid [call]:** one room service does signalling and is also the fallback relay. Guests try WebRTC first and fall
back to the room's WebSocket when it fails, so no TURN service is needed. The first step can ship relay-only, with
the snapshot channel behind one interface so P2P is added later without touching host or guest logic.

### 4.3 Where the crewmate looks

1. **A browser page served by the relay** (phone, tablet, second monitor, or a browser on their gaming PC). Nothing
   to install: the crewmate opens a link. This is the first step.
2. **Their own BCA in follower mode**, so their **in-game overlay** shows the host's hold: their BCA's main process
   subscribes to the relay as a guest, parks its own run (as SuperCargo does) and feeds the host's projection to its
   own clients and overlay. The overlay is a local window on the crewmate's PC, so this is the only way a crewmate
   gets the hold *over their game*. Second step.

### 4.4 Using the game log's crew events [call]

Independent of the transport, the parsed-but-dropped share events can make crew play visible on the host:

- a contract accepted through `MissionShared` is marked **shared by** another player (so the host knows it is
  someone else's contract riding in this hold);
- `PlayerJoined` / `PlayerLeft` on the host's contracts give a **crew on this contract** count.

They do not identify a crewmate's BCA, and BCA never treats them as authorisation. Two crewmates who each run BCA
will both log the same shared contract; follower mode (§4.3) is what keeps one plan, the host's, rather than two
competing ones.

## 5. Recommendation

**First step: the read-only crew-guest role, published through a relay, viewed in a browser page.** [call]

### 5.1 The pieces

1. `src/core` — `crewSnapshot(...)`: the allow-listed projection of §4.1, with a test that fails when a new
   `AppState` or `PublicSettings` field appears without a decision for guests.
2. `src/main/crew/` — the crew session. START CREW opens one outbound WebSocket to the relay, publishes the
   projection (debounced, with a rising `rev`, as SuperCargo does) and the shared `view` (held stop, current / next
   location). END CREW closes it and tells the relay to drop the code. Off by default; nothing is sent until the
   owner starts a crew. Reconnects with back-off and republishes the latest snapshot on reconnect.
3. `relay/` — a new, small package in this repo (its own `package.json`, deployed separately): routes
   `/c/<code>` to one room per crew, keeps only the **latest** snapshot in memory to hand to a guest who joins
   late, fans it out to subscribers, and serves the guest page. Rooms die with END CREW or after a quiet timeout.
4. **The guest page** — the existing client in guest mode (same Hold, Manifest and Route components, edit controls
   hidden, a `CREW · VIEW ONLY` mark, a camera of its own), built as a separate bundle and served by the relay, so
   cargo marks, destination colours and the 3D hold look exactly as on the host. It never talks to the host PC.
5. Settings › SECOND SCREEN gains a CREW block (this PC only, like the pairing code): START / END CREW, the guest
   link and its QR, the relay's state (`CONNECTED`, `RECONNECTING…`) and how many guests watch.

### 5.2 Hosting the relay: zero cost [owner: no hosting costs]

The owner does not want to pay for hosting, at any scale. That rules out a VM, a container host or anything billed by
use. Proposed: **Cloudflare Workers + a Durable Object per crew room, on the Workers Free plan, with no payment
method on the account.** [call]

- **Zero cost is structural, not a hope.** On the Free plan, going over a daily allowance makes further operations
  fail with an error; it does not bill
  ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing)). With no card on the account
  there is nothing to charge. The failure mode is "crew unavailable until 00:00 UTC", which BCA shows plainly
  (`CREW RELAY BUSY — TRY AGAIN LATER`) and which never touches the solo app.
- **The allowance (2026-12-16):** 100,000 Durable Object requests a day and 13,000 GB-s of duration, reset at
  00:00 UTC. Opening a WebSocket is a request; messages *from* the room to guests are free; pings are free;
  incoming messages count at 20:1 for billing (whether that ratio also applies to the free cap is not stated, so
  budget them 1:1). WebSocket hibernation keeps an idle room from using duration.
- **Budget per crew session, worst case (1:1):** the host connects once and publishes on change, debounced to at
  most one snapshot every 2 s; a two-hour loading evening is a few hundred publishes, plus one connect per guest.
  About **300 requests a crew evening → roughly 300 crew evenings a day** before the cap; at the 20:1 ratio, several
  thousand. Fine for the owner's crews and a modest community; not for a large one.
- **If BCA outgrows it, it stays free by spending less, not by paying:** the hybrid of §4.2.2 sends snapshots peer
  to peer and uses the room only for signalling (about ten messages per guest) and as the fallback for the ~25–35 %
  of connections that cannot go direct. That cuts room traffic by roughly two thirds or more. Each player could
  also point BCA at their own free relay (a one-command deploy), so no single quota is shared.
- Not proposed: Cloudflare TURN (free only up to 1,000 GB, then billed), Supabase (free tier pauses idle projects
  and is a database for what is only a broadcast), or public free signalling servers run by third parties (no
  guarantee they stay up or stay free).

### 5.3 Privacy and abuse [call]

- **The relay cannot read the run.** The host encrypts every snapshot (AES-GCM, WebCrypto in both Electron and the
  browser) with a key made at START CREW. The key travels only in the guest link's `#fragment`
  (`https://<relay>/c/<code>#<key>`), which browsers never send to a server. The relay sees ciphertext, a code and
  sizes only.
- **Two secrets.** The crew code lets a guest subscribe; a separate host secret, never in the link, is needed to
  publish or end the room. A guest can never write.
- The code is long enough not to be guessed (e.g. 10 characters from SuperCargo's 29-letter alphabet, ~48 bits);
  the relay rate-limits subscribes per address.
- Nothing is kept at rest: the latest ciphertext lives in the room's memory and is gone when the room ends.
- END CREW makes a new code and key next time, so an old link is dead.

### 5.4 Testing with one computer [owner asked]

The owner has one PC. Three levels, cheapest first:

1. **Automated, no internet:** the relay also runs locally (`npm run relay:dev`, the same code under Wrangler's
   local runtime or plain Node). An integration test in the main suite starts the relay on localhost, a host crew
   session from a fixture state, and a headless guest; it asserts the guest receives and decrypts the projection,
   sees a change within a second, cannot publish, and gets nothing after END CREW. A unit test asserts the relay
   only ever handles ciphertext.
2. **Through the real internet, same PC:** with the relay deployed, START CREW on BCA and open the guest link in
   another browser on the same PC. The bytes go out to the relay and back, so this tests the real path except the
   other player's network.
3. **Truly external, still one person:** open the guest link on a **phone with Wi-Fi off** (mobile data). That is a
   different network and carrier NAT, exactly a crewmate's situation. Then load a few boxes in game and watch the
   phone follow.

Follower mode (§4.3, step 2) can be tested the same way later with a second BCA started on the same PC with its own
`--user-data-dir` and port.

### 5.5 Next steps

**P2P hybrid** (§4.2.2) when room usage approaches the free cap, or from the start if the owner prefers (§6, Q6).
**Follower mode**: a crewmate's BCA subscribes to the relay and its in-game overlay shows the host's hold. Then,
if wanted, a "loader" permission (§7).

## 6. Questions for the owner

1. **Hosting:** is a Cloudflare account in your name, on the Free plan with no card (so it can never bill, §5.2),
   acceptable for the relay?
2. **Should a guest's camera follow yours?** Proposed: guests follow the held stop but turn their own camera, so a
   guest never spins your overlay.
3. **Rewards and earnings:** hidden from guests (proposed) or shown?
4. **May a guest tick boxes as loaded?** Proposed: not in the first step (read-only); a "loader" permission later.
5. **Is the browser page enough as a first step**, or must a crewmate see the hold in their own in-game overlay from
   day one (follower mode moves up)?
6. **Peer to peer:** start relay-only and add the P2P hybrid when usage nears the free cap (proposed), or build the
   hybrid from the first step to stretch the free allowance from day one?

## 7. Out of scope

- Writing from guests (ticking, moving boxes, confirming stops); a later "loader" permission would send commands
  back through the relay to the host, which applies them through the existing command / ack path with a per-command
  allowlist.
- Merging two crewmates' runs, or splitting a run's contracts between two holds or two ships.
- Voice, chat, or anything social; accounts or identities.
- Anything that touches the game: BCA stays read-only toward it, crew events come only from `Game.log`.
