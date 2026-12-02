import { type GrammarKey,makeAbility,resolveAbilityGrammar } from "@engine/abilities";
import { createDelayedAbility } from "@engine/abilities/createDelayedAbility";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { type AbilityDef,PriorityCategory } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

const payment: AbilityDef = {
    priorityPhases: PriorityCategory.All,
    parts: { AbilityPart_Activate_Mana: { cost: "{1}" } },
};

@RegisterAbilityPart
export class AbilityPart_NafsAsp extends AbilityPart_Effect {
    player: GrammarKey;

    perform() {
        const player = resolveAbilityGrammar(this.player, this.ability);
        if (!(player instanceof Player) || player.lossReason !== undefined) return;
        const { source } = this.ability;

        // 116.2c, 603.7: Each resolution creates its own payment permission and delayed trigger.
        const stopTrigger = createDelayedAbility(this.ability, {
            initialSlate: { DAMAGED_PLAYER: [player] },
            parts: {
                AbilityPart_Trigger_StepStart: { step: "Draw", player: "DAMAGED_PLAYER" },
                AbilityPart_Effect_LoseLife: { target: "DAMAGED_PLAYER", amount: 1 },
            },
        });
        const stopPayment = game.registerSpecialAction({
            player, label: `${source.name} · Pay {1} to avoid losing 1 life`,
            ability: makeAbility(payment, source),
            onTake: () => {
                stopTrigger();
                stopPayment();
            },
        }, { player, step: StepIndex.Draw });
    }
}
