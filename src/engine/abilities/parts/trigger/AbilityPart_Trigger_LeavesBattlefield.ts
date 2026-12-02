import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { beforeZoneChange } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_LeaveGame } from "@engine/events/GameEvent_LeaveGame";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_LeavesBattlefield extends AbilityPart_EventTrigger {
    subject: GrammarKey = "THIS";

    protected subscribe(prepare: PrepareTrigger) {
        const stopMove = beforeZoneChange(move => {
            const permanent = move.departingPermanent;
            if (permanent && permanent === resolveAbilityGrammar(this.subject, this.ability))
                return prepare();
        });
        // CR 603.6c: A permanent also leaves the battlefield when its owner leaves the game.
        const stopDeparture = gameEventManager.records.beforeBatch(actions => {
            const subject = resolveAbilityGrammar(this.subject, this.ability);
            if (!actions.some(event => event instanceof GameEvent_LeaveGame && event.zone instanceof Battlefield
                && !event.object.phasedOut && event.object === subject)) return;
            const queue = prepare();
            return records => {
                if (records.some(record => record.type === GameRecordType.ObjectLeftGame && !record.wasPhasedOut && record.object === subject)) queue();
            };
        });
        return () => { stopMove(); stopDeparture(); };
    }
}
