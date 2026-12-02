import type { Ability,GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { type DamageDealt,GameRecordType } from "@engine/events/GameRecord";
import { Battlefield } from "@engine/Zone";
import Player from "@engine/Player";
import { resolveAbilityGrammar } from "@engine/abilities";
import { AbilityPart_Trigger } from "./AbilityPart_Trigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_DealsDamage extends AbilityPart_Trigger {
    sourcesFrom: GrammarKey;
    recipientsFrom?: GrammarKey;
    storeRecipientAs?: GrammarKey;
    storeAmountAs?: GrammarKey;
    storeSourceControllerAs?: GrammarKey;
    playersOnly = false;
    opponentsOnly = false;
    private stopListening?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield))
            return;

        this.stopListening ??= gameEventManager.records.onBatch(events => {
            const sources = ability.slate[this.sourcesFrom] ?? [resolveAbilityGrammar(this.sourcesFrom, ability)];
            const recipients = this.recipientsFrom && (ability.slate[this.recipientsFrom] ?? [resolveAbilityGrammar(this.recipientsFrom, ability)]);
            const hits = events.filter((event): event is DamageDealt => event.type === GameRecordType.DamageDealt
                && sources.includes(event.source) && (!this.recipientsFrom || recipients.includes(event.recipient))
                && (!this.playersOnly || event.recipient instanceof Player)
                && (!this.opponentsOnly || (event.recipient instanceof Player && event.recipient !== ability.source.controller)));
            // CR 603.2c, 700.1: The trigger's wording determines whether damage to separate recipients counts separately.
            for (const group of Map.groupBy(hits, hit => hit.source).values()) {
                const occurrences = this.storeRecipientAs ? Map.groupBy(group, hit => hit.recipient).values() : [group];
                for (const occurrence of occurrences) {
                    const inputs: Ability["slate"] = {};
                    if (this.storeRecipientAs) inputs[this.storeRecipientAs] = [occurrence[0].recipient];
                    if (this.storeAmountAs) inputs[this.storeAmountAs] = [occurrence.reduce((sum, hit) => sum + hit.amount, 0)];
                    if (this.storeSourceControllerAs) inputs[this.storeSourceControllerAs] = [occurrence[0].source.controller];
                    this.onTrigger(inputs);
                }
            }
        });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }
}
