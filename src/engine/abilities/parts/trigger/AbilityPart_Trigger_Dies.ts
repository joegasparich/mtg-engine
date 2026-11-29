import type { Ability } from "@engine/abilities/Ability";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { beforeZoneChange } from "@engine/events/GameEvent_ChangeCardZone";
import { game } from "@engine/Game";
import { TriggeredStackAbility } from "@engine/GameObject";
import { Battlefield,Graveyard } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Trigger } from "./AbilityPart_Trigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_Dies extends AbilityPart_Trigger {
    subject: GrammarKey | CardPredicate = "THIS";
    storeAs?: GrammarKey;
    beforeMoveSignal?: string;
    private stopListening?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield))
            return;

        this.stopListening ??= beforeZoneChange(move => {
            const dying = move.departingPermanent;
            if (!dying || !(move.newZone instanceof Graveyard))
                return;
            const matches = typeof this.subject === "string" ? dying === resolveAbilityGrammar(this.subject, ability)
                : matchesCardPredicate(dying, this.subject);
            if (!matches)
                return;

            // 603.2c, 603.10a: Each matching death reads the pre-move battlefield into its own slate.
            const inputs = this.storeAs ? { [this.storeAs]: [dying] } : {};
            const trigger = TriggeredStackAbility.create(ability.source.controller, ability, this.outSignal, inputs);
            if (!trigger)
                return;
            if (this.beforeMoveSignal)
                trigger.ability.fireSignal(this.beforeMoveSignal);
            return () => game.stack.queueTrigger(trigger);
        });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }
}
