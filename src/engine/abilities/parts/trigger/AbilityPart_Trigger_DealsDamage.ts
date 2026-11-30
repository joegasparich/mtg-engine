import type { Ability,GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { type DamageDealt,GameRecordType } from "@engine/events/GameRecord";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Trigger } from "./AbilityPart_Trigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_DealsDamage extends AbilityPart_Trigger {
    sourcesFrom: GrammarKey;
    recipientsFrom: GrammarKey;
    storeRecipientAs: GrammarKey;
    private stopListening?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield))
            return;

        this.stopListening ??= gameEventManager.records.onBatch(events => {
            const sources = ability.slate[this.sourcesFrom];
            const recipients = ability.slate[this.recipientsFrom];
            const hits = events.filter((event): event is DamageDealt => event.type === GameRecordType.DamageDealt
                && sources?.includes(event.source) && recipients?.includes(event.recipient));
            // CR 603.2c: Simultaneous damage triggers once for each matching source/recipient pair.
            for (const group of Map.groupBy(hits, hit => hit.source).values()) {
                for (const recipient of new Set(group.map(hit => hit.recipient)))
                    this.onTrigger({ [this.storeRecipientAs]: [recipient] });
            }
        });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }
}
