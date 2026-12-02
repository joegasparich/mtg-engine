import { CARD_HEIGHT,CARD_WIDTH } from "./cardDimensions";

const FAN_RADIUS = 1550;
const MAX_CARD_SPACING = 64;
const MAX_FAN_ANGLE = 0.20; // Radians from the center of the hand to either end.

export function handFan(cardCount: number, areaWidth: number) {
    const halfCount = Math.max(0, (cardCount - 1) / 2);
    const halfWidth = Math.max(0, (areaWidth * 0.67 - CARD_WIDTH) / 2);
    const halfAngle = Math.min(
        Math.asin(Math.min(1, halfWidth / FAN_RADIUS)),
        MAX_FAN_ANGLE,
        halfCount * MAX_CARD_SPACING / FAN_RADIUS,
    );

    const edgeDrop = FAN_RADIUS * (1 - Math.cos(halfAngle));
    const edgeHalfHeight = (CARD_HEIGHT * Math.cos(halfAngle) + CARD_WIDTH * Math.sin(halfAngle)) / 2;
    const centerY = -Math.max(CARD_HEIGHT / 2 + 24, edgeDrop + edgeHalfHeight + 8);
    const edgeHalfWidth = (CARD_WIDTH * Math.cos(halfAngle) + CARD_HEIGHT * Math.sin(halfAngle)) / 2;

    return {
        halfWidth: FAN_RADIUS * Math.sin(halfAngle) + edgeHalfWidth,
        cards: Array.from({ length: cardCount }, (_, index) => {
            const angle = halfCount > 0 ? (index - halfCount) / halfCount * halfAngle : 0;
            return {
                x: FAN_RADIUS * Math.sin(angle),
                y: centerY + FAN_RADIUS * (1 - Math.cos(angle)),
                angle: angle * 180 / Math.PI,
            };
        }),
    };
}
