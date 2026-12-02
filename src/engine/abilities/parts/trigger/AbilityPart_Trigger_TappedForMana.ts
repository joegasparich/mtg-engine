import { type Ability,copyAbilityForResolution,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { GameEvent_CheckTappedMana } from "@engine/events/GameEvent_CheckTappedMana";
import gameEventManager,{ type EventCheck } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { type Permanent,TriggeredStackAbility } from "@engine/GameObject";
import type { ManaAmount } from "@engine/mana";
import type Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Trigger } from "./AbilityPart_Trigger";

@RegisterAbilityPart
export class AbilityPart_Trigger_TappedForMana extends AbilityPart_Trigger {
    subject?: GrammarKey;
    predicate?: CardPredicate;
    playerAs?: GrammarKey;
    manaAs?: GrammarKey;
    private stopListening?: () => void;

    private inputs(player: Player, mana: Readonly<ManaAmount>): Ability["slate"] {
        const inputs: Ability["slate"] = {};
        if (this.playerAs) inputs[this.playerAs] = [player];
        if (this.manaAs) inputs[this.manaAs] = [mana];
        return inputs;
    }

    private matches(permanent: Permanent) {
        return (!this.subject || permanent === resolveAbilityGrammar(this.subject, this.ability))
            && matchesCardPredicate(permanent, this.predicate);
    }

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield) || this.stopListening) return;
        this.stopListening = gameEventManager.records.on(GameRecordType.TappedForMana, ({ permanent, player, mana, cause }) => {
            if (!this.matches(permanent)) return;
            const trigger = TriggeredStackAbility.create(ability.source.controller, ability, this.outSignal, this.inputs(player, mana));
            if (trigger) {
                const choices = cause.manaPlan?.choices.get(ability);
                if (choices) trigger.ability.plannedManaChoices = [...choices];
                game.stack.queueTrigger(trigger);
            }
        });
        // CR 106.12a: These triggers depend on the amount after replacements, including in payment previews.
        if (ability.def.isManaAbility) gameEventManager.onCheck({ check: this.preview, beforeCommit: true });
    }

    private readonly preview = ({ events }: EventCheck) => {
        for (const event of events) {
            if (!(event instanceof GameEvent_CheckTappedMana) || !this.matches(event.permanent)) continue;
            const player = event.player;
            const trigger = copyAbilityForResolution(this.ability, this.ability.source.controller, this.inputs(player, event.produced));
            if (trigger.meetsConditions())
                event.bonuses.set(this.ability, trigger.manaOutputOptions(player, this.outSignal));
        }
    };

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
        gameEventManager.offCheck(this.preview);
    }
}
