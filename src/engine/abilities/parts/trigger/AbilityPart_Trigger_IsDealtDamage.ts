import { type Ability,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Trigger } from "./AbilityPart_Trigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_IsDealtDamage extends AbilityPart_Trigger {
    recipient: GrammarKey;
    storeAmountAs: GrammarKey;
    private stopListening?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield)) return;

        this.stopListening ??= gameEventManager.records.onBatch(events => {
            const recipient = resolveAbilityGrammar(this.recipient, ability);
            // CR 700.1: Simultaneous damage to this recipient is one occurrence for this trigger.
            let amount = 0;
            for (const event of events) {
                if (event.type === GameRecordType.DamageDealt && event.recipient === recipient)
                    amount += event.amount;
            }
            if (amount > 0) this.onTrigger({ [this.storeAmountAs]: [amount] });
        });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }
}
