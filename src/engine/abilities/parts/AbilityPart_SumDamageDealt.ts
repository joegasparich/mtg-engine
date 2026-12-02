import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { CardType } from "~/defs";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_SumDamageDealt extends AbilityPart_Effect {
    recipient: GrammarKey;
    sourceType: CardType;
    factor = 1;
    saveAs: GrammarKey;
    outSignal: string;

    perform() {
        const recipient = resolveAbilityGrammar(this.recipient, this.ability);
        // CR 120.3, 120.8: Count damage actually dealt, using the source's type when it dealt the damage.
        const damage = gameEventManager.records.thisTurn(GameRecordType.DamageDealt)
            .filter(record => record.recipient === recipient && record.sourceTypes.includes(this.sourceType))
            .reduce((total, record) => total + record.amount, 0);
        this.ability.slate[this.saveAs] = [damage * this.factor];
        this.ability.fireSignal(this.outSignal);
    }
}
