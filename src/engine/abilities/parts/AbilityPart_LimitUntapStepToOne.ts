import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import { GameEvent_UntapForTurn } from "@engine/events/GameEvent_UntapForTurn";
import gameEventManager,{ GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_LimitUntapStepToOne extends AbilityPart_ContinuousEffect {
    predicate: CardPredicate;

    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            beforeCommit: true,
            check: check => {
                if (!check.committing) return;
                for (const event of check.events) {
                    const pending = event instanceof ChoosePermanentToUntap ? event : undefined;
                    const untap = pending?.untap ?? event;
                    if (!(untap instanceof GameEvent_UntapForTurn)) continue;

                    const cards = untap.tappedPermanents.filter(card => matchesCardPredicate(card, this.predicate)
                        && gameEventManager.checkEvent(new GameEvent_UntapCard(card)));
                    if (cards.length > 1) {
                        const group = { sourceName: this.ability.source.name, cards };
                        check.replace(event, new ChoosePermanentToUntap(untap, [...(pending?.groups ?? []), group]));
                    }
                }
            },
        };
    }
}

type UntapGroup = { sourceName: string; cards: Permanent[] };

class ChoosePermanentToUntap extends GameEvent {
    type = GameEventType.Log;
    label = "Choose a permanent to untap";

    constructor(readonly untap: GameEvent_UntapForTurn, readonly groups: readonly UntapGroup[]) {
        super();
    }

    perform(): boolean {
        const { untap, groups } = this;
        game.requestResolutionChoice({
            player: untap.player, sourceName: [...new Set(groups.map(group => group.sourceName))].join(", "),
            prompt: "Choose a permanent to untap.", options: [...new Set(groups.flatMap(group => group.cards))], count: 1,
            presentation: CardChoicePresentation.SingleCardOnBoard, visibility: CardChoiceVisibility.Public, earlierChoices: [],
        }, ([chosen]) => {
            // A choice uses the allowance of every group it belongs to, including overlapping restrictions.
            const used = groups.filter(group => group.cards.some(card => card === chosen));
            const excluded = new Set(used.flatMap(group => group.cards));
            untap.candidates = untap.tappedPermanents.filter(card => card === chosen || !excluded.has(card));
            gameEventManager.performImmediate(untap);
        });
        return false;
    }
}
