import type Game from "@engine/Game";
import { flightPose,planThrow } from "@ui/chaosOrb/flight";
import { footprint,touchedCards,type Point } from "@ui/chaosOrb/landing";

export type ThrowInput = { angle: number; power: number };
type ThrowCard = { id: number; center: Point; rotation: number };
export type ThrowBoard = {
    size: { width: number; height: number };
    cardSize: { width: number; height: number };
    origin: Point;
    rotation: number;
    cards: readonly ThrowCard[];
};

export function validAim(aim: unknown): aim is ThrowInput {
    if (!aim || typeof aim !== "object" || !("angle" in aim) || !("power" in aim)) return false;
    return typeof aim.angle === "number" && Math.abs(aim.angle) <= 2 * Math.PI
        && typeof aim.power === "number" && aim.power >= 0 && aim.power <= 1;
}

// Use one board in game coordinates for every client, independent of viewport size.
export function throwBoard(view: ReturnType<Game["observe"]>, source: number): ThrowBoard {
    const size = { width: 1000, height: 660 };
    const lanes = view.players.length > 2 ? 2 : 1;
    const cardSize = { width: 58, height: 82 };
    const cards = view.players.flatMap((player, seat) => {
        const bottom = seat === 0 || seat === 3;
        const right = seat >= 2;
        const halfWidth = size.width / lanes;
        const columns = Math.max(1, Math.floor((halfWidth - 48) / (cardSize.width + 12)));
        const rows = Math.max(1, Math.ceil(player.battlefield.length / columns));
        return player.battlefield.map((card, index) => ({
            id: card.id,
            center: {
                x: (right ? halfWidth : 0) + 24 + (index % columns + .5) * (halfWidth - 48) / columns,
                y: size.height / 2 + (bottom ? 1 : -1) * (96 + Math.floor(index / columns) * Math.min(94, 198 / rows)),
            },
            rotation: (bottom ? 0 : Math.PI) + (card.tapped ? Math.PI / 2 : 0),
        }));
    });
    const origin = cards.find(card => card.id === source);
    return { size, cardSize, origin: origin?.center ?? { x: 500, y: 330 }, rotation: origin?.rotation ?? 0,
        cards: cards.filter(card => card.id !== source).reverse() };
}

export function throwFlight(board: ThrowBoard, aim: ThrowInput) {
    return planThrow(board.origin, aim.angle, aim.power, board.size);
}

export function throwHits(board: ThrowBoard, aim: ThrowInput) {
    const { width, height } = board.cardSize;
    const flight = throwFlight(board, aim);
    const polygon = footprint(flight.landing, width, height, board.rotation + flightPose(flight, 1).rotation);
    return touchedCards(polygon, board.cards.map(card =>
        ({ card: card.id, corners: footprint(card.center, width, height, card.rotation) })));
}
