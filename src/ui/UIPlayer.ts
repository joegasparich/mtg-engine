import * as PIXI from "pixi.js";

import Player from "@engine/Player";
import { UIBattlefield } from "@ui/UIBattlefield";
import { CARD_HEIGHT } from "@ui/UICard";
import { UIHand } from "@ui/UIHand";

export class UIPlayer extends PIXI.Container {
    player: Player;

    readonly handArea = new PIXI.Container();
    hand: UIHand;
    battlefield: UIBattlefield;

    constructor(player: Player, position: PIXI.Point, rotation: number) {
        super();

        this.player = player;
        this.position = position;
        this.angle = rotation;

        this.battlefield = new UIBattlefield(player.battlefield);
        this.hand = new UIHand(player.hand, halfWidth =>
            this.battlefield.updatePositions(CARD_HEIGHT + 30 - this.handArea.y, halfWidth));

        this.addChild(this.battlefield);
        this.handArea.addChild(this.hand);
        this.addChild(this.handArea);
    }
}