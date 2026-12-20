import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadReferenceData } from "@core/data/load";
import {
  cargoShipsByClass,
  createGameFacts,
  createSettled,
  pilotedCargoShip,
  placeAt,
} from "@core/telemetry/gameFacts";
import type { ActorView, ShipFrame, TelemetryFrame } from "@shared/telemetry";

const ref = loadReferenceData(resolve(__dirname, "../../../data/reference"));
const ships = cargoShipsByClass(ref);

const frame = (
  ship: Partial<ShipFrame> | null,
  actor: Partial<ActorView> | null,
): TelemetryFrame =>
  ({
    ship: ship && { className: null, landed: null, ...ship },
    actor: actor && { locomotion: null, crewRole: null, place: null, ...actor },
    changed: [],
  }) as unknown as TelemetryFrame;
const pilot = (
  className: string,
  landed: boolean | null = true,
  place: string | null = null,
): TelemetryFrame =>
  frame(
    { className, landed },
    { locomotion: "seated", crewRole: "pilot", place },
  );

describe("cargoShipsByClass", () => {
  it("names the cargo ship of a game class, through its name with or without the manufacturer", () => {
    expect(ships.get("drak_ironclad")).toBe(
      ref.ships.find((s) => s.name.endsWith("Ironclad"))!.name,
    );
    expect(ships.get("anvl_carrack_bis2950")).toBe("Anvil Carrack");
  });

  it("a class that is no cargo ship is none", () => {
    expect(ships.get("aegs_gladius")).toBeUndefined();
  });
});

describe("pilotedCargoShip", () => {
  it("only in the pilot seat", () => {
    expect(pilotedCargoShip(pilot("DRAK_Ironclad"), ships)).toMatch(
      /Ironclad$/,
    );
    expect(
      pilotedCargoShip(
        frame(
          { className: "DRAK_Ironclad" },
          { locomotion: "seated", crewRole: "gunner" },
        ),
        ships,
      ),
    ).toBeNull();
    expect(
      pilotedCargoShip(
        frame({ className: "DRAK_Ironclad" }, { locomotion: "onFoot" }),
        ships,
      ),
    ).toBeNull();
    expect(pilotedCargoShip(null, ships)).toBeNull();
  });
});

describe("placeAt", () => {
  it("on foot, or seated in a landed ship", () => {
    expect(
      placeAt(frame(null, { locomotion: "onFoot", place: "Lorville" })),
    ).toBe("Lorville");
    expect(placeAt(pilot("DRAK_Ironclad", true, "Port Tressler"))).toBe(
      "Port Tressler",
    );
  });

  it("not while flying past, in EVA, or with no place", () => {
    expect(placeAt(pilot("DRAK_Ironclad", false, "Port Tressler"))).toBeNull();
    expect(
      placeAt(frame(null, { locomotion: "eva", place: "Port Tressler" })),
    ).toBeNull();
    expect(placeAt(frame(null, { locomotion: "onFoot" }))).toBeNull();
  });
});

describe("createSettled", () => {
  it("reports a value once it held, once", () => {
    const settle = createSettled<string>(1000);
    expect(settle("a", 0)).toBeNull();
    expect(settle("a", 999)).toBeNull();
    expect(settle("a", 1000)).toBe("a");
    expect(settle("a", 5000)).toBeNull();
  });

  it("a short gap is not a change; a gap that held reports the value again", () => {
    const settle = createSettled<string>(1000);
    settle("a", 0);
    expect(settle("a", 1000)).toBe("a");
    settle(null, 1100);
    settle("a", 1200);
    expect(settle("a", 2500)).toBeNull();
    settle(null, 3000);
    settle(null, 4000);
    settle("a", 4100);
    expect(settle("a", 5100)).toBe("a");
  });
});

describe("createGameFacts", () => {
  it("reports the ship and the place after they hold; reset reports them again", () => {
    const facts = createGameFacts(ref, 1000);
    const f = pilot("DRAK_Ironclad", true, "Port Tressler");
    expect(facts.frame(f, 0)).toEqual({ ship: null, place: null });
    const got = facts.frame(f, 1000);
    expect(got.ship).toMatch(/Ironclad$/);
    expect(got.place).toBe("Port Tressler");
    expect(facts.frame(f, 2000)).toEqual({ ship: null, place: null });
    facts.reset();
    facts.frame(f, 3000);
    expect(facts.frame(f, 4000).place).toBe("Port Tressler");
  });
});
