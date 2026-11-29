import type { Ability } from "@engine/abilities/Ability";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { GameEvent_StepStart } from "@engine/events/GameEvent_Step";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { StepIndex } from "@engine/Step";
import { CardType } from "~/defs";
import { AbilityPart_Trigger } from "../trigger/AbilityPart_Trigger";

enum NetherShadowSignal {
    Resolve = "NETHER_SHADOW_RESOLVE",
}

@RegisterAbilityPart
export class AbilityPart_NetherShadowGraveyardTrigger extends AbilityPart_Trigger {
    private stopListening?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        const { source } = ability;
        if (source.zone !== source.owner.graveyard) return;

        // CR 603.4: Check at the owner's upkeep and again when this occurrence resolves.
        this.stopListening ??= gameEventManager.onGamePerformed<GameEvent_StepStart>(GameEventType.StepStart,
            () => game.stack.abilityTriggered(source.owner, ability, NetherShadowSignal.Resolve, {}), {
                matches: event => event.stepIndex === StepIndex.Upkeep && event.player === source.owner
                    && this.hasThreeCreaturesAbove(),
            });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }

    private hasThreeCreaturesAbove() {
        const { source } = this.ability;
        const cards = source.owner.graveyard.objects;
        const position = cards.indexOf(source);
        // CR 404.2: The top of the graveyard is the end of the array.
        return position >= 0 && cards.slice(position + 1)
            .filter(card => !card.card.isToken && card.hasType(CardType.Creature)).length >= 3;
    }

    onSignalFired(signal: string) {
        if (signal === NetherShadowSignal.Resolve && this.hasThreeCreaturesAbove())
            this.ability.fireSignal(this.outSignal);
    }
}
