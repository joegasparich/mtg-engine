import { resolveAbilityGrammar } from "@engine/abilities";
import { ExtremumOperator,optionsAtExtremum } from "@engine/abilities/Extremum";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ContinuousEffectKind,type OneShotEffect } from "@engine/effects/EffectSystem";
import { change,Layer } from "@engine/effects/Layers";
import gameEventManager,{ GameEvent_CheckControlChange } from "@engine/events/GameEventManager";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Juxtapose extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const controller = this.ability.controller ?? this.ability.source.controller;
        const other = resolveAbilityGrammar("PLAYER", this.ability);
        if (!controller || !(other instanceof Player) || controller === other) return;

        const exchange = (cardType: CardType, after: () => void) => {
            const options = (player: Player) => optionsAtExtremum(player.battlefield.objects.filter(card => card.hasType(cardType)),
                ExtremumOperator.Greatest, card => ManaUtility.getManaValue(card.cost));
            if (!options(controller).length || !options(other).length) return after();

            const players = game.turnOrder().filter(player => player === controller || player === other);
            const selected = new Map<Player, Permanent>();
            const choose = (index: number) => {
                const player = players[index];
                if (!player) {
                    const left = selected.get(controller), right = selected.get(other);
                    // CR 701.12a–b: The exchange is atomic. Both objects' controllers must be able to change.
                    if (left?.zone instanceof Battlefield && right?.zone instanceof Battlefield
                        && left.controller === controller && right.controller === other
                        && gameEventManager.checkEvent(new GameEvent_CheckControlChange(left, controller, other))
                        && gameEventManager.checkEvent(new GameEvent_CheckControlChange(right, other, controller))) {
                        gameEventManager.effects.startContinuous(this.ability, { kind: ContinuousEffectKind.Layered,
                            effect: { select: () => [left, right], changes: [change(Layer.Control,
                                card => [card === left ? other : controller] as const, (state, recipient) => { state.controller = recipient; })] },
                        });
                    }
                    return after();
                }
                const choices = options(player);
                if (!choices.length) return after();
                const finish = (card: Permanent) => { selected.set(player, card); choose(index + 1); };
                if (choices.length === 1) return finish(choices[0]);
                game.requestResolutionChoice({ player, sourceName: this.ability.source.name,
                    visibility: CardChoiceVisibility.Public, earlierChoices: [], count: 1, options: choices,
                    prompt: `Choose the ${cardType.toLowerCase()} to exchange.`,
                }, ([card]) => { if (card instanceof Permanent) finish(card); else after(); });
            };
            choose(0);
        };
        exchange(CardType.Creature, () => effect.continueResolution(() => exchange(CardType.Artifact, () => {})));
    }
}
