export type Point = { x: number; y: number };
type Polygon = readonly Point[];

// Corners are in clockwise screen order, even on the far player's rotated battlefield.
export function footprint(center: Point, width: number, height: number, angle: number): Point[] {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
        const x = sx * width / 2, y = sy * height / 2;
        return { x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos };
    });
}

const epsilon = 1e-7;

// Clip a convex polygon against one edge. Keep points and lines as valid contacts.
function split(points: Polygon, a: Point, b: Point) {
    const inside: Point[] = [], outside: Point[] = [];
    const side = (p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    let previous = points.at(-1);
    let hasOutside = false;
    for (const point of points) {
        const d = side(point), last = side(previous);
        if ((d > epsilon && last < -epsilon) || (d < -epsilon && last > epsilon)) {
            const t = last / (last - d);
            const cross = { x: previous.x + t * (point.x - previous.x), y: previous.y + t * (point.y - previous.y) };
            inside.push(cross);
            outside.push(cross);
        }
        if (d >= -epsilon) inside.push(point);
        if (d <= epsilon) outside.push(point);
        if (d < -epsilon) hasOutside = true;
        previous = point;
    }
    return { inside, outside: hasOutside ? outside : [] };
}

// Each convex piece outside a card remains available to touch cards beneath it.
function clip(points: Polygon, card: Polygon) {
    let contact = points;
    const uncovered: Polygon[] = [];
    for (let i = 0; i < card.length && contact.length; i++) {
        const { inside, outside } = split(contact, card[i], card[(i + 1) % card.length]);
        if (outside.length) uncovered.push(outside);
        contact = inside;
    }
    return { contact, uncovered: contact.length ? uncovered : [points] };
}

export function touchedCards<T>(orb: Polygon, topFirst: readonly { card: T; corners: Polygon }[]): T[] {
    const hits: T[] = [];
    const covers: Polygon[] = [];
    for (const { card, corners } of topFirst) {
        const { contact } = clip(orb, corners);
        if (!contact.length) continue;
        let exposed = [contact];
        for (const cover of covers) {
            exposed = exposed.flatMap(polygon => clip(polygon, cover).uncovered);
            if (!exposed.length) break;
        }
        if (exposed.length) hits.push(card);
        covers.push(corners);
    }
    return hits;
}
