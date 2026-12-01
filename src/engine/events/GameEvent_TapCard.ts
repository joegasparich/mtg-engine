import { Permanent } from "@engine/GameObject";
import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_TapCard extends GameEvent {
    type = GameEventType.TapCard;

    constructor(readonly permanent: Permanent) {
        super();
        this.label = `Card ${this.permanent.logName} was tapped`;
    }

    perform(record: AppendGameRecord): boolean {
        if (!this.permanent.zone)
            return false;

        // CR 603.2e, 701.26a: Only an actual untapped-to-tapped transition applies the replacement.
        if (!this.permanent.tapped) {
            this.permanent.tapped = true;
            record({ type: GameRecordType.BecomesTapped, permanent: this.permanent });
        }
        return true;
    }
}

// 508.1f: Tapping a declared attacker is a turn-based action.
export class GameEvent_TapAttacker extends GameEvent_TapCard {}
