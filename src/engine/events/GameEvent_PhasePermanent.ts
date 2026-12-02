import { game } from "@engine/Game";
import type { Permanent,PhasingGroup } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_PhaseOut extends GameEvent {
    type = GameEventType.PhaseOut;
    readonly group: PhasingGroup = { root: this.permanent };

    constructor(readonly permanent: Permanent) {
        super();
        this.label = `${permanent.logName} phased out`;
    }

    perform(record: AppendGameRecord): boolean {
        if (!(this.permanent.zone instanceof Battlefield)) return false;

        // CR 702.26g: Attachments phase out indirectly, even under a different controller.
        const attached = game.players.flatMap(player => player.battlefield.objects).filter(card => card.attachedTo);
        const group = new Set<Permanent>([this.permanent]);
        for (const host of group)
            for (const card of attached)
                if (card.attachedTo === host) group.add(card);

        const before = [...group].map(permanent => ({ permanent, characteristics: permanent.characteristics }));
        for (const { permanent, characteristics } of before) {
            permanent.phaseOut(this.group, characteristics);
            record({ type: GameRecordType.PhasedOut, permanent, tapped: permanent.tapped });
        }
        return true;
    }
}

export class GameEvent_PhaseIn extends GameEvent {
    type = GameEventType.PhaseIn;

    constructor(readonly permanent: Permanent, readonly tapped = false,
        private readonly group = permanent.phasingGroup) {
        super();
        this.label = `${permanent.logName} phased in`;
    }

    perform(record: AppendGameRecord): boolean {
        if (this.group?.root !== this.permanent || this.permanent.phasingGroup !== this.group
            || !(this.permanent.physicalZone instanceof Battlefield)) return false;

        for (const player of game.players) {
            for (const permanent of [...player.battlefield.phasedOutPermanents]) {
                if (permanent.phasingGroup !== this.group) continue;
                permanent.phaseIn(this.tapped && permanent === this.permanent);
                record({ type: GameRecordType.PhasedIn, permanent, tapped: permanent.tapped });
            }
        }
        return true;
    }
}
