import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_CountPermanentsAtTurnStart extends AbilityPart_Effect {
    predicate?: CardPredicate;
    saveAs: string;
    outSignal?: string;

    perform() {
        const [turn] = gameEventManager.records.thisTurn(GameRecordType.TurnStarted);
        const count = turn?.controlledPermanents.filter(state => matchesCardPredicate(state, this.predicate)).length ?? 0;
        this.ability.slate[this.saveAs] = [count];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }
}
