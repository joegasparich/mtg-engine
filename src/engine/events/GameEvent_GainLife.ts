import type Player from "@engine/Player";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_GainLife extends GameEvent {
    type = GameEventType.GainLife;

    constructor(readonly player: Player, readonly amount: number) {
        super();
        this.label = `Player ${player.id} gained ${amount} life`;
    }

    // CR 119.3, 119.9: A gain of zero produces no event to apply or replace.
    get canGainLife() {
        return this.player.lossReason === undefined && Number.isSafeInteger(this.amount) && this.amount > 0;
    }

    perform(record: AppendGameRecord): boolean {
        if (!this.canGainLife) return false;
        this.player.life += this.amount;
        record({ type: GameRecordType.LifeGained, player: this.player, amount: this.amount });
        return true;
    }
}
