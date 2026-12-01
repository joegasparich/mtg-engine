import * as PIXI from "pixi.js";

import { Zone } from "@engine/Zone";
import UICard from "@ui/UICard";
import { pixi } from "@ui/UIRoot";

export class UIZone<T extends PIXI.Container = UICard> extends PIXI.Container<T | UICard> {
    constructor(public readonly zone: Zone) {
        super();
    }

    addCard(uiCard: UICard, origin?: PIXI.PointData) {
        this.addChild(uiCard);
        if (origin)
            this.toLocal(origin, null, uiCard.position);
        else
            uiCard.position.set(pixi.screen.width * 0.35, -200);
    }

    removeCard(uiCard: UICard) {
        uiCard.leaveZone();
        this.removeChild(uiCard);
    }
}
