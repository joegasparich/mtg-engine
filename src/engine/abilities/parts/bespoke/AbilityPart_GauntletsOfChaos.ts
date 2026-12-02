import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type OneShotEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { change,Layer } from "@engine/effects/Layers";
import { GameEvent_DestroyPermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager,{ GameEvent_CheckControlChange } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { AttachmentSubtype } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_GauntletsOfChaos extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { ability } = this;
        const [first] = ability.readSlateValues("FIRST");
        const [second] = ability.readSlateValues("SECOND");
        if (!(first instanceof Permanent && second instanceof Permanent)
            || !(first.zone instanceof Battlefield && second.zone instanceof Battlefield)) return;
        const firstPlayer = first.controller;
        const secondPlayer = second.controller;
        if (firstPlayer === secondPlayer
            || !gameEventManager.checkEvent(new GameEvent_CheckControlChange(first, firstPlayer, secondPlayer))
            || !gameEventManager.checkEvent(new GameEvent_CheckControlChange(second, secondPlayer, firstPlayer))) return;

        // CR 701.10a–b: Exchange is atomic. One effect establishes both control changes.
        gameEventManager.effects.startContinuous(ability, { kind: ContinuousEffectKind.Layered, effect: {
            select: () => [first, second],
            changes: [change(Layer.Control, object => [object === first ? secondPlayer : firstPlayer] as const,
                (state, player) => { state.controller = player; })],
        } });
        effect.continueResolution(() => {
            const auras = game.remainingPlayers.flatMap(player => player.battlefield.objects).filter(permanent =>
                (permanent.attachedTo === first || permanent.attachedTo === second) && permanent.subtypes.includes(AttachmentSubtype.Aura));
            if (auras.length) effect.performSimultaneous(auras.map(aura => new GameEvent_DestroyPermanent(aura)));
        });
    }
}
