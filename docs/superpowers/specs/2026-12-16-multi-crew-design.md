# Multi-crew: crewmates share the cargo and hold view — design proposal

Date: 2026-12-16. Status: **proposal**, nothing built, awaiting the owner's choice of approach (§5). Each rule is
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
  BCA today over HTTP; a crewmate on the open internet cannot, and should not by port forwarding (§4, option B).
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
- **Read-only.** The server refuses every `ClientMsg` from a guest except `screen.view` and the guest's own
  (local) camera; nothing a guest does changes the host's run. [call: a later "loader" permission could allow
  ticking boxes, §7]
- **An allow-listed projection, not the snapshot.** A guest gets `crewSnapshot(state, plan, view)`: contracts
  (commodity, SCU, pickup / drop-off), the plan's stops and hold boxes with placements, `locationColors`, ship, held
  stop and current / next location. **Never**: settings (the log path holds the Windows user name), parse warnings
  (raw log lines carry handles and ids), the read queue and captures, pairing / LAN / firewall status, update status,
  history and earnings, `connections`. [call: whether rewards are shown is the owner's, §6]
- **The same client, a guest mode.** Hold, Manifest and Route render from the projection as today, with every edit
  control hidden. Cargo marks and destination chips work unchanged because they are derived from contracts.

### 4.2 The transport

| | Transport | For | Trade-off |
|---|---|---|---|
| **A** | **Same network.** The guest opens the host's LAN address in a browser, as a tablet does, with the crew code instead of the pairing code. | LAN parties, two PCs in one house. | Zero infrastructure, works with today's HTTPS / firewall / entry-page work. Does not reach a crewmate in another house. |
| **A+** | **A over a private overlay network** the players already use (Tailscale, ZeroTier). | Friends who install one VPN app once. | Still zero BCA infrastructure, and it already connects over plain HTTP today (§2). HTTPS there would need the CA to cover `100.64/10` addresses; the QR / address shown would need to offer the overlay address. Asks each player to install and sign in to a VPN. |
| B | Port forwarding the host's BCA to the internet. | — | **Rejected.** The server is built for a trusted LAN (cookie pairing, Host allowlist, CA scoped to private ranges). Exposing it invites scans and brute force, and asks players to change their router. |
| **C** | **A relay.** A small hosted WebSocket relay: the host's BCA dials out and publishes the guest projection under a crew code; guests' browsers or BCA apps dial out and subscribe. SuperCargo's model, without a database. | Any crewmates, anywhere, no setup. | BCA gains a service to run, pay for and keep up (e.g. a Cloudflare Durable Object, a few dollars a month at most at this scale). Snapshots pass through it, so it must hold nothing at rest, carry no identity beyond the code, and be off until the owner starts a crew. |
| D | Peer to peer (WebRTC data channel). | — | Still needs a signalling server (so C's cost without C's simplicity) and TURN for strict NATs. Not worth it for a read-only stream. |
| E | No live link: share a snapshot (a link or a file of the stop's hold plan). | A one-off "here is where it goes". | Trivial, but stale after the first box; not what loading together needs. |

### 4.3 Where the crewmate looks

1. **A browser** (phone, tablet, second monitor) on the guest projection. Works with every transport above.
2. **Their own BCA in follower mode**, so their **in-game overlay** shows the host's hold: their BCA's main process
   subscribes to the host as a guest, parks its own run (as SuperCargo does) and feeds the follower projection to
   its own clients and overlay. The overlay is a local window on the crewmate's PC, so this is the only way a
   crewmate gets the hold *over their game*. It needs a transport the crewmate's BCA can dial (A+, C).

### 4.4 Using the game log's crew events [call]

Independent of the transport, the parsed-but-dropped share events can make crew play visible on the host:

- a contract accepted through `MissionShared` is marked **shared by** another player (so the host knows it is
  someone else's contract riding in this hold);
- `PlayerJoined` / `PlayerLeft` on the host's contracts give a **crew on this contract** count.

They do not identify a crewmate's BCA, and BCA never treats them as authorisation. Two crewmates who each run BCA
will both log the same shared contract; follower mode (above) is what keeps one plan, the host's, rather than two
competing ones.

## 5. Recommendation

**First step: the crew-guest role over the transport that already exists (A, and A+ by accepting overlay-network
addresses).** [call]

- It is needed by every later transport: C and follower mode publish the same `crewSnapshot` and enforce the same
  read-only rule, so none of this work is thrown away.
- It adds no service, no account and nothing that leaves the PC unless the owner hands out a crew code.
- It closes a real gap even for the owner alone: today a friend at the same LAN given the pairing code can archive
  the owner's run.
- It is testable the project's way: the projection is pure core code with unit tests (assert what is *not* in it),
  and the server refusal is a table-driven test over every `ClientMsg` type.

Sketch of that first slice (the plan decides the details):

1. `src/core` — `crewSnapshot(...)`: the allow-listed projection, with a test that fails when a new `AppState` or
   `PublicSettings` field appears without a decision for guests.
2. `src/main` — crew session: start / end, a crew code shown on the PC only (like the pairing code, rate-limited the
   same way), a guest cookie distinct from the pairing cookie, guest sockets that receive only the projection and
   `view`, and refusal of every write from them.
3. `src/client` — guest mode: same screens, edit controls hidden, a `CREW · VIEW ONLY` mark, and a local camera
   (§6).
4. Settings › SECOND SCREEN gains a CREW block: START CREW / END CREW, the code and a QR, the guests connected now.
5. A+: document it in `SECOND-SCREEN-SETUP.md` (it connects over HTTP today) and let the crew block show the
   overlay-network address as well as the LAN one. HTTPS over the overlay network (`100.64.0.0/10` in the CA's SANs)
   only if the owner wants it. [call]

**Second step: the relay (C) and follower mode**, once the owner has used the guest view with a real crew and
confirms that crewmates in other houses are the common case. Then BCA takes on a hosted service, which is the
owner's decision.

**Not recommended:** port forwarding (B), WebRTC (D).

## 6. Questions for the owner

1. **Who are your crewmates, usually?** Same house / LAN party (A is enough), friends who would install Tailscale
   (A+), or random players from a Discord (needs C)?
2. **Should a guest's camera follow yours?** The overlay made the camera one shared value. Proposed [call]: guests
   follow the held stop but turn their own camera, so a guest never spins the host's overlay.
3. **Rewards and earnings:** hidden from guests (proposed) or shown?
4. **May a guest tick boxes as loaded?** Proposed: not in the first step (read-only); a "loader" permission later.
5. **Is a hosted relay acceptable at all** for BCA (a service to pay for and keep running), or should BCA stay
   strictly PC-plus-LAN?

## 7. Out of scope

- Writing from guests (ticking, moving boxes, confirming stops); a later "loader" permission would reuse the
  existing command / ack path with a per-command allowlist.
- Merging two crewmates' runs, or splitting a run's contracts between two holds or two ships.
- Voice, chat, or anything social; accounts or identities.
- Anything that touches the game: BCA stays read-only toward it, crew events come only from `Game.log`.
