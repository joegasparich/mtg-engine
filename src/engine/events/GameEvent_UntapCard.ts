import { Permanent } from "@engine/GameObject";
import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_UntapCard extends GameEvent {
    type = GameEventType.UntapCard;

    permanent: Permanent;

    constructor(permanent: Permanent) {
        super();

        this.permanent = permanent;

        this.label = `Card ${this.permanent.logName} was untapped`;
    }

    perform(record: AppendGameRecord): boolean {
        if (!this.permanent.zone)
            return false;

        if (this.permanent.tapped) {
            this.permanent.tapped = false;
            record({ type: GameRecordType.BecomesUntapped, permanent: this.permanent });
        }
        return true;
    }
}
