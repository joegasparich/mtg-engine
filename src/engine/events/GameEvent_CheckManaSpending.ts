import { ManaSpending } from "@engine/ManaSpending";
import type Player from "@engine/Player";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";

export class GameEvent_CheckManaSpending extends GameEvent {
    type = GameEventType.CheckManaSpending;
    readonly spending = new ManaSpending();

    private constructor(readonly player: Player) { super(); }

    static forPlayer(player: Player): ManaSpending {
        const check = new GameEvent_CheckManaSpending(player);
        gameEventManager.checkEvent(check);
        return check.spending;
    }
}
