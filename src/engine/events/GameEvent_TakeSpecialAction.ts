import type { ActionResult } from "@engine/ActionResult";
import { GameEvent,GameEventType } from "./GameEventManager";

export class GameEvent_TakeSpecialAction extends GameEvent {
    type = GameEventType.TakeSpecialAction;

    constructor(label: string, private readonly takeAction: () => ActionResult) {
        super();
        this.label = label;
    }

    perform(): ActionResult {
        return this.takeAction();
    }
}
