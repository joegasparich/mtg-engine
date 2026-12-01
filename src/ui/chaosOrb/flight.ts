import type { Point } from "./landing";

// A sweep takes one pass to reach the far end and a second pass to return.
export function meterPosition(elapsedMS: number, passMS: number) {
    return 1 - Math.abs(1 - (elapsedMS / passMS) % 2);
}

export function planThrow(origin: Point, angle: number, power: number, board: { width: number; height: number }) {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const edgeX = dx >= 0 ? board.width : 0;
    const edgeY = dy >= 0 ? board.height : 0;
    const toX = Math.abs(dx) < 1e-9 ? Infinity : (edgeX - origin.x) / dx;
    const toY = Math.abs(dy) < 1e-9 ? Infinity : (edgeY - origin.y) / dy;
    const distance = Math.max(0, Math.min(toX, toY)) * power ** 2;
    return {
        origin, landing: { x: origin.x + dx * distance, y: origin.y + dy * distance },
        spin: Math.PI * (1.4 + 1.2 * power), lift: 75 + power * 110,
    };
}

export function flightPose(flight: ReturnType<typeof planThrow>, t: number) {
    const arc = 4 * t * (1 - t);
    const x = flight.origin.x + (flight.landing.x - flight.origin.x) * t;
    const groundY = flight.origin.y + (flight.landing.y - flight.origin.y) * t;
    // Two complete end-over-end flips. The sign selects which side is facing up.
    const flip = Math.cos(t * 4 * Math.PI);
    // An end-over-end flip brings the printed top edge of the back to the opposite end.
    const rotation = t * flight.spin + (flip < 0 ? Math.PI : 0);
    return { x, groundY, y: groundY - arc * flight.lift, rotation,
        scale: 1 + 0.38 * arc, flip, elevation: arc };
}
