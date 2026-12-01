import { CombatManager } from "@engine/CombatManager";
import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import type { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { GameEvent_TapCard } from "./GameEvent_TapCard";

export class GameEvent_RegeneratePermanent extends GameEvent {
    type = GameEventType.RegeneratePermanent;

    constructor(readonly permanent: Permanent, private readonly consumeShield: () => void) {
        super();
        this.label = `Permanent ${permanent.logName} regenerated`;
    }

    override get preparation() {
        const permanent = this.permanent;
        if (!(permanent.zone instanceof Battlefield) || permanent.tapped) return;
        return { player: permanent.controller, prepare: (resume: (events: GameEvent[]) => void) =>
            resume([new GameEvent_TapCard(permanent)]) };
    }

    perform(): boolean {
        if (this.permanent.retired || !(this.permanent.zone instanceof Battlefield))
            return false;

        // 701.19a and 506.4: Clear damage, tap, and remove it from combat as the replacement.
        this.permanent.damageTaken = 0;
        CombatManager.removeFromCombat(this.permanent);
        this.consumeShield();
        return true;
    }
}
