import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { beforePermanentLeaves } from "@engine/abilities/beforePermanentLeaves";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_UntapsOrLeaves extends AbilityPart_EventTrigger {
    subject: GrammarKey = "THIS";

    protected subscribe(prepare: PrepareTrigger) {
        const subject = () => resolveAbilityGrammar(this.subject, this.ability);
        const untap = gameEventManager.records.on(GameRecordType.BecomesUntapped, ({ permanent }) => {
            if (permanent === subject()) prepare()();
        });
        const leave = beforePermanentLeaves(subject, prepare);
        return () => { untap(); leave(); };
    }
}
