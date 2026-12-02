import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import gameEventManager from "@engine/events/GameEventManager";
import { GameEvent_PhaseIn,GameEvent_PhaseOut } from "@engine/events/GameEvent_PhasePermanent";
import { GameRecordType } from "@engine/events/GameRecord";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_PhaseOutUntilSourceLeaves extends AbilityPart_Effect {
    permanentsFrom: string;
    returnTapped = false;

    perform(effect: OneShotEffect) {
        const { source } = this.ability;
        // CR 610.4c: The same source must still be on the battlefield when its trigger resolves.
        if (!(source.physicalZone instanceof Battlefield)) return;

        for (const permanent of getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield)) {
            const phaseOut = new GameEvent_PhaseOut(permanent);
            effect.performImmediate(phaseOut);
            if (permanent.phasingGroup !== phaseOut.group) continue;

            // CR 610.4–610.4a: End this duration on the source's departure or if the group phases in early.
            const stop = gameEventManager.records.onBatch(records => {
                if (records.some(record => record.type === GameRecordType.PhasedIn && record.permanent === permanent
                    || record.type === GameRecordType.ObjectLeftGame && record.object === permanent)) {
                    stop();
                } else if (records.some(record => record.type === GameRecordType.ZoneChanged && record.oldObject === source
                    || record.type === GameRecordType.ObjectLeftGame && record.object === source && !record.wasPhasedOut)) {
                    stop();
                    gameEventManager.performImmediate(new GameEvent_PhaseIn(permanent, this.returnTapped, phaseOut.group));
                }
            });
        }
    }
}
