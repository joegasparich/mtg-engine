import { actionResult } from "@engine/ActionResult";
import type { Ability } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { DiscardCause,GameEvent_ChangeCardZone,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_DrawCard } from "@engine/events/GameEvent_DrawCard";
import gameEventManager,{ GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { StepIndex } from "@engine/Step";
import { AbilityPart_ContinuousEffect } from "../AbilityPart_ContinuousEffect";

class ChainsDrawReplacement extends GameEvent {
    type = GameEventType.ReplaceDraw;
    label = "Replace draw with a discard or mill";

    constructor(private readonly draw: GameEvent_DrawCard, private readonly replacement: Ability) { super(); }

    perform() {
        const { player } = this.draw;
        const options = [...player.hand.objects];
        if (!options.length) {
            const top = player.library.getTopCard();
            if (top) gameEventManager.performImmediate(new GameEvent_ChangeCardZone(top, player.graveyard));
            return true;
        }
        return actionResult(finish => {
            const discard = ([card]: typeof options) => {
                if (!card) { finish(false); return; }
                const discard = new GameEvent_DiscardCard(player, card, DiscardCause.Effect);
                discard.effect = this.effect;
                gameEventManager.performImmediate(discard, success => {
                    if (success) {
                        // CR 614.5: This replacement has already modified this draw, but another can apply.
                        const history = new Set([...this.draw.appliedReplacements, this.replacement]);
                        const followUp = new GameEvent_DrawCard(player, history);
                        followUp.effect = this.effect;
                        gameEventManager.performImmediate(followUp, () => finish(true));
                    } else {
                        const top = player.library.getTopCard();
                        if (top) gameEventManager.performImmediate(new GameEvent_ChangeCardZone(top, player.graveyard));
                        finish(true);
                    }
                });
            };
            if (options.length === 1) discard(options);
            else game.requestResolutionChoice({
                player, sourceName: this.replacement.source.name, prompt: "Choose a card to discard.",
                options, count: 1, presentation: CardChoicePresentation.SingleCardOnBoard,
                visibility: CardChoiceVisibility.Private, lookAtOptions: true,
            }, cards => discard([...cards]));
        });
    }
}

@RegisterAbilityPart
export class AbilityPart_ChainsOfMephistopheles extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            playerOrdered: check => {
                const draw = check.event;
                if (!(draw instanceof GameEvent_DrawCard) || draw.appliedReplacements.has(this.ability)) return;
                if (game.currentStepIndex === StepIndex.Draw && game.currentTurnPlayer() === draw.player
                    && !gameEventManager.records.thisTurn(GameRecordType.CardDrawn)
                        .some(record => record.player === draw.player && record.step === StepIndex.Draw)) return;
                check.replace(new ChainsDrawReplacement(draw, this.ability),
                    { player: draw.player, label: `Replace the draw with ${this.ability.source.name}` });
            },
        };
    }
}
