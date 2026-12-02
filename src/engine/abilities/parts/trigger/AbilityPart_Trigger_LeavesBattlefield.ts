import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { beforePermanentLeaves } from "@engine/abilities/beforePermanentLeaves";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_LeavesBattlefield extends AbilityPart_EventTrigger {
    subject: GrammarKey = "THIS";

    protected subscribe(prepare: PrepareTrigger) {
        return beforePermanentLeaves(() => resolveAbilityGrammar(this.subject, this.ability), prepare);
    }
}
