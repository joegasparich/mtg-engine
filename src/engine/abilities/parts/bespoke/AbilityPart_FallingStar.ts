import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import { GameEvent_TapCard } from "@engine/events/GameEvent_TapCard";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_FallingStar extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { source } = this.ability;
        const player = this.ability.controller ?? source.controller;
        const eligible = (object: CardObject): object is Permanent => object instanceof Permanent
            && object.zone instanceof Battlefield && object.hasType(CardType.Creature);
        const options = game.remainingPlayers.flatMap(player => player.battlefield.objects).filter(eligible);
        if (!options.length) return;
        game.requestResolutionChoice({
            player, sourceName: source.name, source, presentation: CardChoicePresentation.ChaosOrbThrow,
            prompt: "Lock the angle as the arrow sweeps.", options, minCount: 0, count: options.length,
            visibility: CardChoiceVisibility.Public, earlierChoices: [],
        }, hits => {
            if (!hits.length) return;
            const damaged = new Set<Permanent>();
            const stop = gameEventManager.records.on(GameRecordType.DamageDealt, hit => {
                if (hit.cause.effect === effect && hit.source === source && hit.recipient instanceof Permanent)
                    damaged.add(hit.recipient);
            });
            // Damage the touched creatures together, then tap each creature actually dealt damage.
            effect.performSimultaneous(hits.filter(eligible).map(creature => new GameEvent_DealDamage(source, creature, 3)));
            effect.continueResolution(() => {
                stop();
                effect.performSimultaneous([...damaged].filter(creature => !creature.tapped).map(creature => new GameEvent_TapCard(creature)));
            });
        }, eligible);
    }
}
