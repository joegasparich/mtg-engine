import { CombatManager } from "@engine/CombatManager";
import { CardObject,Permanent } from "@engine/GameObject";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_LeaveGame extends GameEvent {
    type = GameEventType.LeaveGame;
    readonly zone = this.object.zone;
    constructor(readonly object: CardObject) { super(); }

    perform(record: AppendGameRecord) {
        if (!this.object.zone || this.object.owner.lossReason === undefined) return false;
        if (this.object instanceof Permanent) CombatManager.removeFromCombat(this.object);
        this.object.zone.onLeave(this.object);
        record({ type: GameRecordType.ObjectLeftGame, object: this.object, zone: this.zone });
        return true;
    }
}
