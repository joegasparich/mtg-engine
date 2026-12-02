import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent,Spell } from "@engine/GameObject";
import type { CardType } from "~/defs";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_Enters extends AbilityPart_EventTrigger {
    subject?: GrammarKey;
    type?: CardType;
    storeAs?: GrammarKey;
    storeSpellXAs?: GrammarKey;

    protected subscribe(prepare: PrepareTrigger) {
        // 603.6a: Check the new permanent, including the source of its own enters trigger.
        return gameEventManager.records.on(GameRecordType.ZoneChanged, ({ newObject, oldObject, cause }) => {
            const queue = prepare({
                ...(this.storeAs ? { [this.storeAs]: [newObject] } : {}),
                // CR 107.3m: An enters ability can use the resolving permanent spell's announced X.
                ...(this.storeSpellXAs ? { [this.storeSpellXAs]: [cause.resolvesPermanentSpell && oldObject instanceof Spell ? oldObject.chosenX : 0] } : {}),
            });
            queue();
        }, {
            matches: ({ newObject }) => newObject instanceof Permanent
                && (!this.subject || newObject === resolveAbilityGrammar(this.subject, this.ability))
                && (!this.type || newObject.hasType(this.type)),
        });
    }
}
