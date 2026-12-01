import { AbilityPart_ContinuousEffect } from "@engine/abilities/parts/AbilityPart_ContinuousEffect";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { CardChoicePresentation,CardChoiceVisibility,OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { GameEvent_BeginTurn } from "@engine/events/GameEvent_Step";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";

@RegisterAbilityPart
export class AbilityPart_TimeVault extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck, beforeCommit: true, check: check => {
            const source = this.ability.source;
            if (!check.committing || !(source instanceof Permanent) || !source.tapped) return;
            for (const event of check.events) {
                const turn = event instanceof OfferToSkipTurn ? event.turn : event;
                if (!(turn instanceof GameEvent_BeginTurn) || turn.player !== source.controller) continue;
                const vaults = event instanceof OfferToSkipTurn ? event.vaults : [];
                check.replace(event, new OfferToSkipTurn(turn, [...vaults, source]));
            }
        } };
    }
}

class OfferToSkipTurn extends GameEvent {
    type = GameEventType.Log;
    label = "Choose whether to skip the turn";

    constructor(readonly turn: GameEvent_BeginTurn, readonly vaults: Permanent[]) {
        super();
    }

    perform(): boolean {
        const { player } = this.turn;
        const [first] = this.vaults;
        game.requestOptionalChoice({
            player, sourceName: first.name, prompt: `Skip this turn to untap ${first.name}?`,
            acceptLabel: "Skip turn", declineLabel: "Take turn",
        }, decision => {
            if (decision === OptionalDecision.Decline) {
                this.turn.begin();
            } else if (this.vaults.length === 1) {
                this.turn.skip(new GameEvent_UntapCard(first));
            } else {
                // 616.1: Only one Vault can replace this turn. Its controller chooses which one.
                game.requestResolutionChoice({
                    player, sourceName: first.name, prompt: "Choose the permanent to untap.", options: this.vaults,
                    count: 1, presentation: CardChoicePresentation.SingleCardOnBoard,
                    visibility: CardChoiceVisibility.Public, earlierChoices: [],
                }, ([vault]) => this.turn.skip(new GameEvent_UntapCard(vault as Permanent)));
            }
        });
        return false;
    }
}
