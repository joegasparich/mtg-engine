import { CombatManager } from "@engine/CombatManager";
import { CardObject,Permanent } from "@engine/GameObject";
import { Library } from "@engine/Zone";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";
import { cardReveal } from "./GameEvent_RevealCard";

export enum LeaveGameReason {
    OwnerLeft,
    EnterSubgame,
}

export class GameEvent_LeaveGame extends GameEvent {
    type = GameEventType.LeaveGame;
    readonly zone = this.object.physicalZone;
    constructor(readonly object: CardObject, readonly reason: LeaveGameReason) { super(); }

    perform(record: AppendGameRecord) {
        if (!this.zone || this.object.physicalZone !== this.zone) return false;
        if (this.reason === LeaveGameReason.OwnerLeft && this.object.owner.lossReason === undefined) return false;
        if (this.reason === LeaveGameReason.EnterSubgame && !(this.zone instanceof Library)) return false;
        // CR 708.9: A departing player reveals the face-down permanents and spells they own.
        if (this.object.faceDown) record(cardReveal(this.object));
        if (this.object instanceof Permanent) CombatManager.removeFromCombat(this.object);
        const wasPhasedOut = this.object.phasedOut;
        this.zone.onLeave(this.object);
        record({ type: GameRecordType.ObjectLeftGame, object: this.object, zone: this.zone, wasPhasedOut });
        return true;
    }
}
