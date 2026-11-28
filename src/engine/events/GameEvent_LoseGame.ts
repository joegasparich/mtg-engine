import type Player from "@engine/Player";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type RecordRulesEvent,RulesEventType } from "./RulesEvent";

export enum GameLossReason {
    LifeTotal,
    Effect,
}

export class GameEvent_LoseGame extends GameEvent {
    type = GameEventType.LoseGame;

    constructor(readonly player: Player, readonly reason: GameLossReason) {
        super();
        this.label = `Player ${player.id} lost the game`;
    }

    perform(record: RecordRulesEvent): boolean {
        if (this.player.lossReason !== undefined) return false;
        this.player.lossReason = this.reason;
        record({ type: RulesEventType.PlayerLost, player: this.player, reason: this.reason });
        return true;
    }
}
