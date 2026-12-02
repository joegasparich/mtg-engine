import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import { Permanent } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_BlockersCondition extends AbilityPart {
    attacker: GrammarKey;
    allMatch?: CardPredicate;
    atLeastOneOtherMatches?: CardPredicate;

    meetsCondition() {
        const attacker = resolveAbilityGrammar(this.attacker, this.ability);
        if (!(attacker instanceof Permanent)) return false;
        const blockers = [...CombatManager.blockRelationships()]
            .filter(([blocker, blocked]) => blocked === attacker && CombatManager.isBlocking(blocker)).map(([blocker]) => blocker);
        return (!this.allMatch || blockers.every(blocker => matchesCardPredicate(blocker, this.allMatch)))
            && (!this.atLeastOneOtherMatches || blockers.some(blocker => blocker !== this.ability.source
                && matchesCardPredicate(blocker, this.atLeastOneOtherMatches)));
    }
}
