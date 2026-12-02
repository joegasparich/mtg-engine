import type { PointData } from "pixi.js";

import { Hand } from "@engine/Zone";
import UICard from "@ui/UICard";
import { handFan } from "@ui/handFan";
import { pixi } from "@ui/UIRoot";
import { UIZone } from "@ui/UIZone";

export class UIHand extends UIZone {
    areaWidth?: number;

    constructor(hand: Hand, private readonly onLayout: (halfWidth: number) => void) {
        super(hand);
    }

    addCard(uiCard: UICard, origin?: PointData) {
        super.addCard(uiCard, origin);
        this.updatePositions();
    }

    removeCard(uiCard: UICard) {
        super.removeCard(uiCard);
        this.updatePositions();
    }

    updatePositions() {
        const fan = handFan(this.children.length, this.areaWidth ?? pixi.screen.width);
        this.onLayout(fan.halfWidth);
        this.children.forEach((view, index) => {
            const { x, y, angle } = fan.cards[index];
            view.layout(x, y, angle);
        });
    }
}
