import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardObject } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";
import { AbilityPart_SlateValue } from "./AbilityPart_SlateValue";

@RegisterAbilityPart
export class AbilityPart_FilterObjects extends AbilityPart_SlateValue {
    from: string;
    predicate: CardPredicate;

    protected values() {
        return this.ability.readSlateValues(this.from).filter(value =>
            value instanceof CardObject && !value.retired && matchesCardPredicate(value, this.predicate));
    }
}
