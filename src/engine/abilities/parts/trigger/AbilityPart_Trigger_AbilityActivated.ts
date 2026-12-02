import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { CardPredicate } from "~/defs";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_AbilityActivated extends AbilityPart_EventTrigger {
    subject?: GrammarKey;
    predicate?: CardPredicate;
    opponentOnly = false;
    withoutTapCost = false;
    withTapCost = false;
    storeControllerAs?: GrammarKey;
    saveStackAbilityAs?: GrammarKey;

    protected subscribe(prepare: PrepareTrigger) {
        return gameEventManager.records.on(GameRecordType.AbilityActivated, record => {
            const { ability, sourceState, tapsSource, player, stackAbility } = record;
            if ((this.withoutTapCost && tapsSource)
                || (this.withTapCost && !tapsSource)
                || (this.saveStackAbilityAs && !stackAbility)
                || (this.subject && ability.source !== resolveAbilityGrammar(this.subject, this.ability))
                || (this.opponentOnly && player === this.ability.source.controller)
                || !matchesCardPredicate(sourceState, this.predicate)) return;

            // CR 602.2b: This includes mana abilities, after the costs of activation have been paid.
            prepare({
                ...(this.storeControllerAs ? { [this.storeControllerAs]: [sourceState.controller] } : {}),
                ...(this.saveStackAbilityAs ? { [this.saveStackAbilityAs]: [stackAbility] } : {}),
            })();
        });
    }
}
