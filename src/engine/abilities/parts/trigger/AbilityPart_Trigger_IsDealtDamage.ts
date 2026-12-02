import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { type DamageDealt,GameRecordType } from "@engine/events/GameRecord";
import type { CardPredicate } from "~/defs";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_IsDealtDamage extends AbilityPart_EventTrigger {
    recipient: GrammarKey;
    storeAmountAs: GrammarKey;
    sourcePredicate?: CardPredicate;
    groupBySource = false;
    protected subscribe(prepare: PrepareTrigger) {
        return gameEventManager.records.onBatch(events => {
            const recipient = resolveAbilityGrammar(this.recipient, this.ability);
            // CR 700.1: The wording determines whether simultaneous damage is grouped by source.
            const hits = events.filter((event): event is DamageDealt => event.type === GameRecordType.DamageDealt
                && event.recipient === recipient && matchesCardPredicate(event.source, this.sourcePredicate));
            const groups = this.groupBySource ? Map.groupBy(hits, hit => hit.source).values() : [hits];
            for (const group of groups) {
                const amount = group.reduce((sum, hit) => sum + hit.amount, 0);
                if (amount > 0) prepare({ [this.storeAmountAs]: [amount] })();
            }
        });
    }

}
