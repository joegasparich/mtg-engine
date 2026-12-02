import { CARD_HEIGHT,CARD_WIDTH } from "@ui/cardDimensions";
import { fitDraftFan } from "@ui/handFan";

test.each([
    { count: 15, width: 587, height: 30 },
    { count: 15, width: 160, height: 120 },
    { count: 8, width: 575, height: 98 },
    { count: 1, width: 320, height: 220 },
])("all $count cards fit inside a $width by $height draft fan", ({ count, width, height }) => {
    const fan = fitDraftFan(count, width, height);
    const halfWidth = fan.cardWidth / 2;
    const halfHeight = halfWidth * CARD_HEIGHT / CARD_WIDTH;
    expect(fan.cards).toHaveLength(count);
    expect(fan.cardWidth).toBeGreaterThan(0);
    for (const { x, y, angle } of fan.cards) {
        const radians = Math.abs(angle) * Math.PI / 180;
        const halfRotatedWidth = halfWidth * Math.cos(radians) + halfHeight * Math.sin(radians);
        const halfRotatedHeight = halfHeight * Math.cos(radians) + halfWidth * Math.sin(radians);
        expect(Math.abs(x) + halfRotatedWidth).toBeLessThanOrEqual(width / 2 - 3.9);
        expect(Math.abs(y) + halfRotatedHeight).toBeLessThanOrEqual(height / 2 - 3.9);
    }
});
