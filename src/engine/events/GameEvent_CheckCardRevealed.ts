import type { CardObject } from "@engine/GameObject";
import type { ZoneKind } from "@engine/Zone";
import { GameEvent,GameEventType } from "./GameEventManager";

export class GameEvent_CheckCardRevealed extends GameEvent {
    type = GameEventType.CheckCardRevealed;
    revealed = false;

    constructor(readonly card: CardObject, readonly zone: ZoneKind.Hand | ZoneKind.Library) {
        super();
    }
}
