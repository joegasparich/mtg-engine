import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { GameEvent,GameEventType } from "./GameEventManager";

export class GameEvent_BeginBlockerDeclaration extends GameEvent {
    type = GameEventType.BeginBlockerDeclaration;
    label = "Declare blockers";

    constructor(readonly defender: Player) { super(); }

    perform(): boolean {
        // CR 509.1: The defender declares blockers before any player gets priority.
        game.declarationPlayer = this.defender;
        return true;
    }
}
