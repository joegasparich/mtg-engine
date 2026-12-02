import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { CardPredicate } from "~/defs";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_BlocksOrBecomesBlockedBy extends AbilityPart_EventTrigger {
    predicate?: CardPredicate;
    onlyWhenBlocked = false;
    onlyWhenBlocking = false;
    subject: GrammarKey = "THIS";
    saveAs: string;
    saveSubjectAs?: string;

    protected subscribe(prepare: PrepareTrigger) {
        // CR 509.3b,d: Trigger separately for each new blocking relationship.
        return gameEventManager.records.on(GameRecordType.BecomesBlockedBy, ({ attacker, blocker }) => {
            const source = resolveAbilityGrammar(this.subject, this.ability);
            const other = !this.onlyWhenBlocking && source === attacker ? blocker
                : !this.onlyWhenBlocked && source === blocker ? attacker : undefined;
            if (other && matchesCardPredicate(other, this.predicate))
                prepare({ [this.saveAs]: [other], ...(this.saveSubjectAs ? { [this.saveSubjectAs]: [source] } : {}) })();
        });
    }
}
