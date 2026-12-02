import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { DiscardCause,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_DiscardToLibrary extends AbilityPart_RuleEffect {
    protected rule(): ContinuousEffect {
        const controller = this.reference("THIS.controller");
        return { kind: ContinuousEffectKind.EventCheck, playerOrdered: ({ event, replace }) => {
            if (!(event instanceof GameEvent_DiscardCard) || event.cause !== DiscardCause.Effect || !event.canMove
                || event.player !== controller() || event.newZone !== event.player.graveyard) return;
            const { player, cardObject } = event;
            replace(event, {
                player, label: "Discard to the top of your library instead",
                confirm: resume => game.requestOptionalChoice({
                    player, sourceName: this.ability.source.name, prompt: `Where do you want to discard ${cardObject.name}?`,
                    acceptLabel: "Top of library", declineLabel: "Graveyard",
                }, decision => resume(decision === OptionalDecision.Accept)),
                onApply: () => {
                    event.newZone = player.library;
                    event.putsOnTopOfLibrary = true;
                },
            });
        } };
    }
}
