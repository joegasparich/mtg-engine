import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { CardPredicate } from "~/defs";
import { AbilityPart_SlateValue } from "../AbilityPart_SlateValue";

@RegisterAbilityPart
export class AbilityPart_SelectDamageSources extends AbilityPart_SlateValue {
    recipient: GrammarKey;
    predicate?: CardPredicate;

    protected values() {
        const recipient = resolveAbilityGrammar(this.recipient, this.ability);
        return [...new Set(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)
            .filter(record => record.recipient === recipient && matchesCardPredicate(record.source, this.predicate))
            .map(record => record.source))];
    }
}
