import { throwHits,validAim,type ThrowBoard } from "./throw";

test("a throw uses the canonical board and returns only exposed cards the orb touches", () => {
    const board: ThrowBoard = {
        size: { width: 1000, height: 660 },
        origin: { x: 100, y: 100 },
        rotation: 0,
        cardSize: { width: 58, height: 82 },
        cards: [
            { id: 1, center: { x: 550, y: 100 }, rotation: 0 },
            { id: 2, center: { x: 550, y: 100 }, rotation: 0 },
            { id: 3, center: { x: 750, y: 100 }, rotation: 0 },
        ],
    };
    expect(throwHits(board, { angle: 0, power: Math.sqrt(.5) })).toEqual([1]);
    expect(validAim({ angle: 0, power: 2 })).toBe(false);
    expect(validAim({ angle: Infinity, power: .5 })).toBe(false);
});
