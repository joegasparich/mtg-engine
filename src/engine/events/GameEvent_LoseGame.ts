import type Player from "@engine/Player";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export enum GameLossReason {
    LifeTotal,
    Effect,
    EmptyLibrary,
    Poison,
    CommanderDamage,
}

export class GameEvent_LoseGame extends GameEvent {
    type = GameEventType.LoseGame;

    constructor(readonly player: Player, readonly reason: GameLossReason) {
        super();
        this.label = `Player ${player.id} lost the game`;
    }

    perform(record: AppendGameRecord): boolean {
        if (this.player.lossReason !== undefined) return false;
        this.player.lossReason = this.reason;
        record({ type: GameRecordType.PlayerLost, player: this.player, reason: this.reason });
        return true;
    }
}
