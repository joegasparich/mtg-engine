import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import gameEventManager from "@engine/events/GameEventManager";
import { RulesEventType } from "@engine/events/RulesEvent";
import { Permanent } from "@engine/GameObject";
import type { CardType } from "~/defs";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "./AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_Enters extends AbilityPart_EventTrigger {
    subject?: GrammarKey;
    type?: CardType;
    storeAs?: GrammarKey;

    protected subscribe(prepare: PrepareTrigger) {
        // 603.6a: Check the new permanent, including the source of its own enters trigger.
        return gameEventManager.rules.on(RulesEventType.ZoneChanged, ({ newObject }) => {
            const queue = prepare(this.storeAs ? { [this.storeAs]: [newObject] } : {});
            queue();
        }, {
            matches: ({ newObject }) => newObject instanceof Permanent
                && (!this.subject || newObject === resolveAbilityGrammar(this.subject, this.ability))
                && (!this.type || newObject.hasType(this.type)),
        });
    }
}
