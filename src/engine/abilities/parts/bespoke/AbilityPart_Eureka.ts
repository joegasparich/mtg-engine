import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { CardChoicePresentation,CardChoiceVisibility,OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import { AttachmentSubtype,CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Eureka extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { controller,source } = this.ability;
        const players = game.turnOrder(controller.id);
        const next = (index: number, anyPlaced: boolean) => {
            const player = players[index];
            if (!player) {
                if (anyPlaced) effect.continueResolution(() => next(0, false));
                return;
            }
            this.choosePermanent(effect, player, source.name, placed => effect.continueResolution(() => next(index + 1, anyPlaced || placed)));
        };
        next(0, false);
    }

    private choosePermanent(effect: OneShotEffect, player: Player, sourceName: string, done: (placed: boolean) => void) {
        const battlefield = () => game.remainingPlayers.flatMap(other => other.battlefield.objects);
        const options = () => player.hand.objects.filter(card =>
            !card.hasType(CardType.Instant) && !card.hasType(CardType.Sorcery)
            && (!card.subtypes.includes(AttachmentSubtype.Aura) || battlefield().some(host => card.canAttachTo(host))));
        if (player.lossReason !== undefined || !options().length) return done(false);
        game.requestOptionalChoice({ player, sourceName, prompt: "Put a permanent card onto the battlefield?",
            acceptLabel: "Choose a permanent card", declineLabel: "Pass" }, decision => {
            if (decision !== OptionalDecision.Accept) return done(false);
            game.requestResolutionChoice({ player, sourceName, prompt: "Choose a permanent card.", options: options(),
                count: 1, visibility: CardChoiceVisibility.Private, lookAtOptions: true, presentation: CardChoicePresentation.SingleCardOnBoard },
            ([card]) => {
                const put = (attachedTo?: typeof card) => {
                    const move = new GameEvent_ChangeCardZone(card, player.battlefield, { controller: player, putOntoBattlefieldBy: player, attachedTo });
                    effect.emit(move);
                    effect.continueResolution(() => done(!!move.newObject && move.newZone instanceof Battlefield));
                };
                if (!card.subtypes.includes(AttachmentSubtype.Aura)) return put();
                // CR 303.4f: A player putting an Aura directly onto the battlefield chooses its legal attachment.
                const eligible = () => battlefield().filter(host => card.canAttachTo(host));
                game.requestResolutionChoice({ player, sourceName, prompt: "Choose what the Aura will enchant.", options: eligible(),
                    count: 1, visibility: CardChoiceVisibility.Public, earlierChoices: [] },
                ([host]) => put(host), host => eligible().some(allowed => allowed === host));
            }, card => options().includes(card));
        });
    }
}
