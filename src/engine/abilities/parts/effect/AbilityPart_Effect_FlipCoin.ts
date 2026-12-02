import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { CoinSide,GameEvent_CoinFlipped } from "@engine/events/GameEvent_CoinFlipped";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { randInt } from "@utility/randomUtility";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

const sides = [CoinSide.Heads, CoinSide.Tails] as const;

@RegisterAbilityPart
export class AbilityPart_Effect_FlipCoin extends AbilityPart_Effect {
    winSignal?: string;
    loseSignal?: string;

    perform(effect: OneShotEffect) {
        const { ability } = this;
        const player = ability.controller ?? ability.source.controller;
        if (!player) return;

        // CR 705.1–2: Sample either side with equal probability after the player calls it.
        const currentGame = game;
        effect.continueResolution(() => {
            const choice: OptionChoice = {
                kind: ResolutionChoiceKind.Option, player, sourceName: ability.source.name,
                prompt: "Call the coin flip.", options: sides,
                submit: (actor, index) => currentGame.submitResolutionChoice(choice, actor,
                    () => Number.isInteger(index) && !!sides[index],
                    () => {
                        const called = sides[index];
                        const result = sides[randInt(0, sides.length)];
                        effect.performImmediate(new GameEvent_CoinFlipped(player, choice.sourceName, called, result));
                        const signal = called === result ? this.winSignal : this.loseSignal;
                        if (signal) ability.fireSignal(signal);
                    }),
            };
            currentGame.openResolutionChoice(choice);
        });
    }
}
