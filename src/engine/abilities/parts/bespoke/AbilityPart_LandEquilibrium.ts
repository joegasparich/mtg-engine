import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone,GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { Battlefield } from "@engine/Zone";
import { CardType } from "~/defs";
import { AbilityPart_ContinuousEffect } from "../AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_LandEquilibrium extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
            const move = check.event;
            if (!(move instanceof GameEvent_ChangeCardZone) || !(move.newZone instanceof Battlefield)
                || move.oldZone instanceof Battlefield || !move.oldObject.hasType(CardType.Land)) return;

            const { source } = this.ability;
            const controller = source.controller;
            const player = move.incomingController;
            if (!controller || !game.opponentsOf(controller).includes(player)) return;
            const lands = player.battlefield.objects.filter(permanent => permanent.hasType(CardType.Land));
            if (lands.length < controller.battlefield.objects.filter(permanent => permanent.hasType(CardType.Land)).length) return;

            // CR 614.5: This replacement still performs the entry, then adds a separate instruction.
            check.replace(move, { player, label: source.logName, onApply: () => {
                const previous = move.callback;
                move.then(() => {
                    previous?.();
                    gameEventManager.continueResolution(() => {
                        const options = player.battlefield.objects.filter(permanent => permanent.hasType(CardType.Land)
                            && gameEventManager.checkEvent(new GameEvent_SacrificePermanent(player, permanent)));
                        if (!options.length) return;
                        const sacrifice = (land: typeof options[number]) => {
                            if (land) gameEventManager.performImmediate(new GameEvent_SacrificePermanent(player, land));
                        };
                        if (options.length === 1) return sacrifice(options[0]);
                        game.requestResolutionChoice({ player, sourceName: source.name, prompt: "Choose a land to sacrifice.",
                            visibility: CardChoiceVisibility.Public, earlierChoices: [], options, count: 1,
                        }, ([land]) => sacrifice(land as typeof options[number]));
                    });
                });
            } });
        } };
    }
}
