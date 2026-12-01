import type Player from "@engine/Player";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";
import { GameRecordType } from "./GameRecord";

export class GameEvent_CheckLandPlayLimit extends GameEvent {
    type = GameEventType.CheckLandPlayLimit;
    limit = 1;

    constructor(readonly player: Player) { super(); }

    static allows(player: Player) {
        // CR 305.2a: Count land plays under all permissions this turn.
        const check = new GameEvent_CheckLandPlayLimit(player);
        return gameEventManager.checkEvent(check) && gameEventManager.records.thisTurn(GameRecordType.LandPlayed)
            .filter(play => play.player === player).length < check.limit;
    }
}
