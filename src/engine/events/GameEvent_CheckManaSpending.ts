import { ManaSpending } from "@engine/ManaSpending";
import type Player from "@engine/Player";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";

export class GameEvent_CheckManaSpending extends GameEvent {
    type = GameEventType.CheckManaSpending;
    readonly spending = new ManaSpending();

    private constructor(readonly player: Player, readonly includeSpellOnly: boolean) { super(); }

    static forPlayer(player: Player, includeSpellOnly = true): ManaSpending {
        const check = new GameEvent_CheckManaSpending(player, includeSpellOnly);
        gameEventManager.checkEvent(check);
        return check.spending;
    }
}
