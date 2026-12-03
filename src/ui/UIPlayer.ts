import { boardSeat } from "./boardSource";
import * as PIXI from "pixi.js";

import Player from "@engine/Player";
import { UIBattlefield } from "@ui/UIBattlefield";
import { CARD_HEIGHT } from "@ui/cardDimensions";
import { UIHand } from "@ui/UIHand";

export class UIPlayer extends PIXI.Container {
    player: Player;

    readonly targetAnchor = new PIXI.Container();
    readonly handArea = new PIXI.Container();
    hand: UIHand;
    battlefield: UIBattlefield;

    layoutSeat(width: number, height: number, four: boolean, controlsHeight: number) {
        const id = boardSeat(this.player.id);
        const scale = four ? 0.975 : 1;
        const seatWidth = four ? width / 2 : width;
        this.scale.set(scale);
        this.position.set(seatWidth * (id >= 2 ? 1.5 : 0.5), this.angle === 0 ? height : 0);
        this.handArea.y = id === 0 ? -controlsHeight / scale : 0;
        this.hand.areaWidth = this.battlefield.areaWidth = seatWidth / scale;
        this.battlefield.areaDepth = height / 2 / scale;
        this.hand.updatePositions();
    }

    addTargetArea(select: () => void) {
        const area = new PIXI.Graphics().roundRect(-60, -15, 120, 30, 8)
            .fill(0x492c32).stroke({ color: 0xff887d, width: 2 });
        const label = new PIXI.Text({ text: this.player.name, style: { fontSize: 15, fill: 0xffffff } });
        label.anchor.set(0.5);
        label.angle = -this.angle;
        label.eventMode = "none";
        area.addChild(label);
        area.eventMode = "static";
        area.cursor = "pointer";
        area.on("pointerup", (event: PIXI.FederatedPointerEvent) => {
            if (event.button === 0) select();
        });
        return this.targetAnchor.addChild(area);
    }

    constructor(player: Player, position: PIXI.Point, rotation: number) {
        super();

        this.player = player;
        this.position = position;
        this.angle = rotation;

        this.battlefield = new UIBattlefield(player.battlefield);
        this.hand = new UIHand(player.hand, halfWidth =>
            this.battlefield.updatePositions(CARD_HEIGHT + 30 - this.handArea.y, halfWidth));

        this.addChild(this.battlefield);
        this.handArea.addChild(this.hand, this.targetAnchor);
        this.targetAnchor.y = -22;
        this.addChild(this.handArea);
    }
}