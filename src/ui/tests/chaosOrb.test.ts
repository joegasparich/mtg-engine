import { flightPose,meterPosition,planThrow } from "@ui/chaosOrb/flight";
import { footprint,touchedCards } from "@ui/chaosOrb/landing";

const rect = (x: number, y = 0, angle = 0) => footprint({ x, y }, 10, 20, angle);
const field = (...cards: ReturnType<typeof rect>[]) => cards.map((corners, card) => ({ card, corners }));

test("the resting footprint can touch multiple cards, including just an edge or corner", () => {
    expect(touchedCards(rect(0), field(rect(10), rect(-10, 20), rect(0, -20.01)))).toEqual([0, 1]);
    expect(touchedCards(rect(0), field(rect(40)))).toEqual([]);
});

test("rotated corners, including tapped cards, use the face silhouette", () => {
    expect(touchedCards(rect(0), field(rect(14, 0, Math.PI / 2)))).toEqual([0]);
    expect(touchedCards(rect(0), field(rect(15, 19, Math.PI / 4)))).toEqual([]);
});

test("an exposed Aura can be hit while a completely covered card is shielded", () => {
    const cards = field(rect(0), rect(0, -4), rect(0));
    expect(touchedCards(rect(3), cards)).toEqual([0]);
    expect(touchedCards(rect(0, -2), cards)).toEqual([0, 1]);
    expect(touchedCards(rect(0), field(rect(-5), rect(5), rect(0)))).toEqual([0, 1]);
});

test("timing meters reverse at each end and repeat independently of frame rate", () => {
    expect([0, 150, 600, 900, 1200, 1350].map(t => meterPosition(t, 600))).toEqual([0, 0.25, 1, 0.5, 0, 0.25]);
});

test("power is relative to the edge in the locked direction on a wide board", () => {
    const origin = { x: 120, y: 600 }, board = { width: 1800, height: 800 };
    for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2, -Math.PI / 4]) {
        const full = planThrow(origin, angle, 1, board).landing;
        const half = planThrow(origin, angle, 0.5, board).landing;
        expect(Math.min(Math.abs(full.x), Math.abs(full.y), Math.abs(full.x - board.width), Math.abs(full.y - board.height))).toBeCloseTo(0);
        expect(half.x - origin.x).toBeCloseTo((full.x - origin.x) / 4);
        expect(half.y - origin.y).toBeCloseTo((full.y - origin.y) / 4);
    }
});

test("the locked throw shows both faces and settles flat at the scored position", () => {
    const flight = planThrow({ x: 15, y: 30 }, 0, 0.5, { width: 415, height: 200 });
    expect(flight.landing).toEqual({ x: 115, y: 30 });
    expect(flightPose(flight, 0.25).flip).toBe(-1);
    expect(flightPose(flight, 0.5).flip).toBe(1);
    expect(flightPose(flight, 0.75).flip).toBe(-1);
    expect(flightPose(flight, 1)).toMatchObject({ x: 115, y: 30, flip: 1, scale: 1 });
});

test("end-over-end flipping reverses the printed top edge on each back-facing pass", () => {
    const flight = planThrow({ x: 50, y: 100 }, 0, 0.6, { width: 700, height: 400 });
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const spin = t * flight.spin;
        const expectedOffset = t === 0.25 || t === 0.75 ? Math.PI : 0;
        expect(flightPose(flight, t).rotation - spin).toBeCloseTo(expectedOffset);
    }
});
