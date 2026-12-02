import { type Ability,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Battlefield } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Trigger } from "./AbilityPart_Trigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_BecomesTapped extends AbilityPart_Trigger {
    subject?: GrammarKey;
    storeAs?: GrammarKey;
    storeControllerAs?: GrammarKey;
    predicate?: CardPredicate;
    opponentOnly = false;
    private stopListening?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield))
            return;

        // 603.10: Check the permanent's current characteristics and controller after the event.
        this.stopListening ??= gameEventManager.records.on(GameRecordType.BecomesTapped,
            ({ permanent }) => this.onTrigger({
                ...(this.storeAs ? { [this.storeAs]: [permanent] } : {}),
                ...(this.storeControllerAs ? { [this.storeControllerAs]: [permanent.controller] } : {}),
            }), {
                matches: ({ permanent }) => (!this.subject || permanent === resolveAbilityGrammar(this.subject, ability))
                    && matchesCardPredicate(permanent, this.predicate)
                    && (!this.opponentOnly || permanent.controller !== ability.source.controller),
            });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }
}
