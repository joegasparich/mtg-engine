import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardKind } from "@engine/Card";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DestroyPermanent } from "@engine/events/GameEvent_ChangeCardZone";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ChaosOrb extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { source, controller } = this.ability;
        // CR 400.7: An Orb that left and returned is a different permanent.
        if (!(source instanceof Permanent) || source.retired || !(source.zone instanceof Battlefield)) return;

        const eligible = (card: CardObject): card is Permanent => card instanceof Permanent && !card.retired
            && card !== source && card.card.kind === CardKind.Card && card.zone instanceof Battlefield;
        const options = game.players.flatMap(player => player.battlefield.objects).filter(eligible);
        game.requestResolutionChoice({
            player: controller, sourceName: source.name, source, presentation: CardChoicePresentation.ChaosOrbThrow,
            prompt: "Lock the angle as the arrow sweeps.", options, minCount: 0, count: options.length,
            visibility: CardChoiceVisibility.Public, earlierChoices: [],
        }, hits => {
            // CR 608.2c, 701.8: Destroy everything touched together, then destroy the Orb.
            if (hits.length) effect.performSimultaneous(hits.filter(eligible).map(card => new GameEvent_DestroyPermanent(card)));
            effect.continueResolution(() => effect.performImmediate(new GameEvent_DestroyPermanent(source)));
        }, eligible);
    }
}
