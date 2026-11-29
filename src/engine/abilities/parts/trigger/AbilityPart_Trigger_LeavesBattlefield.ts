import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { beforeZoneChange } from "@engine/events/GameEvent_ChangeCardZone";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_LeavesBattlefield extends AbilityPart_EventTrigger {
    subject: GrammarKey = "THIS";

    protected subscribe(prepare: PrepareTrigger) {
        return beforeZoneChange(move => {
            const permanent = move.departingPermanent;
            if (permanent && permanent === resolveAbilityGrammar(this.subject, this.ability))
                return prepare();
        });
    }
}
