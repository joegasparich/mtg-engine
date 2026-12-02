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
    saveAs: string;

    protected subscribe(prepare: PrepareTrigger) {
        // CR 509.3b,d: Trigger separately for each new blocking relationship.
        const source = this.ability.source;
        return gameEventManager.records.on(GameRecordType.BecomesBlockedBy, ({ attacker, blocker }) => {
            const other = source === attacker ? blocker : !this.onlyWhenBlocked && source === blocker ? attacker : undefined;
            if (other && matchesCardPredicate(other, this.predicate))
                prepare({ [this.saveAs]: [other] })();
        });
    }
}
