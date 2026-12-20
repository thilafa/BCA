// What the player would otherwise enter by hand, read from the game's telemetry: the cargo ship they fly and the
// place they are at. A reading counts only once it has held for a while (a frame of a seat change or a fly-by is not
// a fact), and each fact is reported once per change.
import type { ReferenceData } from "../data/reference";
import type { TelemetryFrame } from "@shared/telemetry";

/** how long a reading must hold before it is reported */
export const FACT_HOLD_MS = 5000;

/**
 * Lower-cased game class name -> the cargo ship (ships.json) it is, through the speeds table's name for the class:
 * the cargo ship named exactly that, or that after its manufacturer (`Ironclad` is `Drake Ironclad`). A class whose
 * name fits no cargo ship, or more than one, is no ship (no guessing).
 */
export function cargoShipsByClass(
  ref: Pick<ReferenceData, "ships" | "shipSpeeds">,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [cls, row] of ref.shipSpeeds) {
    const fits = ref.ships.filter(
      (s) => s.name === row.name || s.name.endsWith(` ${row.name}`),
    );
    if (fits.length === 1) out.set(cls, fits[0]!.name);
  }
  return out;
}

/** the cargo ship the player pilots now, or null (not seated as pilot, or a ship BCA has no hold for) */
export function pilotedCargoShip(
  frame: TelemetryFrame | null,
  ships: ReadonlyMap<string, string>,
): string | null {
  const cls = frame?.ship?.className;
  if (
    !cls ||
    frame?.actor?.locomotion !== "seated" ||
    frame.actor.crewRole !== "pilot"
  )
    return null;
  return ships.get(cls.toLowerCase()) ?? null;
}

/** the place the player is at: only while landed or on foot, so flying past a station is not being there */
export function placeAt(frame: TelemetryFrame | null): string | null {
  const actor = frame?.actor;
  if (!actor?.place) return null;
  const there =
    actor.locomotion === "onFoot" ||
    (actor.locomotion === "seated" && frame?.ship?.landed === true);
  return there ? actor.place : null;
}

/**
 * A value reported once it has held for `holdMs`, and again only after another reading (none included) has held in
 * between: leaving the seat and taking it again reports the ship again; a one-frame gap does not.
 */
export function createSettled<T>(
  holdMs = FACT_HOLD_MS,
): (value: T | null, nowMs: number) => T | null {
  let candidate: T | null = null;
  let since = Number.NEGATIVE_INFINITY;
  let settled: T | null = null;
  return (value, nowMs) => {
    if (value !== candidate) {
      candidate = value;
      since = nowMs;
    }
    if (value === settled || nowMs - since < holdMs) return null;
    settled = value;
    return value;
  };
}

export interface GameFacts {
  /** the ship and place that just settled (each null when nothing new) */
  frame(
    frame: TelemetryFrame | null,
    nowMs: number,
  ): { ship: string | null; place: string | null };
  /** forget what was reported: after a drop, the same ship or place is reported again once it holds */
  reset(): void;
}

export function createGameFacts(
  ref: Pick<ReferenceData, "ships" | "shipSpeeds">,
  holdMs = FACT_HOLD_MS,
): GameFacts {
  const ships = cargoShipsByClass(ref);
  let ship = createSettled<string>(holdMs);
  let place = createSettled<string>(holdMs);
  return {
    frame: (frame, nowMs) => ({
      ship: ship(pilotedCargoShip(frame, ships), nowMs),
      place: place(placeAt(frame), nowMs),
    }),
    reset: () => {
      ship = createSettled<string>(holdMs);
      place = createSettled<string>(holdMs);
    },
  };
}
