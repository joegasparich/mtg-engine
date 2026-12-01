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
        return { kind: ContinuousEffectKind.EventCheck, beforeCommit: true, check: ({ committing, events }) => {
            if (!committing) return;
            for (const event of events) {
                if (!(event instanceof GameEvent_DiscardCard) || event.cause !== DiscardCause.Effect
                    || event.player !== controller() || event.newZone !== event.player.graveyard) continue;

                const { player, cardObject } = event;
                event.chooseDestination ??= finish => game.requestOptionalChoice({
                    player, sourceName: this.ability.source.name, prompt: `Where do you want to discard ${cardObject.name}?`,
                    acceptLabel: "Top of library", declineLabel: "Graveyard",
                }, decision => finish(decision === OptionalDecision.Accept ? player.library : player.graveyard));
            }
        } };
    }
}
