import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_DrawCards } from "@engine/events/GameEvent_DrawCard";
import gameEventManager from "@engine/events/GameEventManager";
import {
    CardChoicePresentation,CardChoiceVisibility,OptionalDecision,ResolutionChoiceKind,
} from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import type { CardObject } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_SylvanLibrary extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { source,controller: player } = this.ability;
        game.requestOptionalChoice({ player, sourceName: source.name, prompt: "Draw two additional cards?",
            acceptLabel: "Draw two cards", declineLabel: "Decline" }, decision => {
            if (decision !== OptionalDecision.Accept) return;
            effect.continueResolution(() => effect.emit(new GameEvent_DrawCards(player, 2)));
            effect.continueResolution(() => {
                const drawn = () => gameEventManager.records.thisTurn(GameRecordType.CardDrawn)
                    .filter(record => record.player === player && record.card.zone === player.hand).map(record => record.card);
                const pick = (chosen: readonly CardObject[]) => {
                    const options = drawn().filter(card => !chosen.includes(card));
                    const count = Math.min(2, chosen.length + options.length);
                    if (chosen.length >= count) return payOrReturn(chosen);
                    if (options.length === 1) return pick([...chosen, ...options]);
                    game.requestResolutionChoice({ player, sourceName: source.name, prompt: "Choose a card drawn this turn.",
                        options, count: 1, visibility: CardChoiceVisibility.Private, lookAtOptions: true,
                        presentation: CardChoicePresentation.SingleCardOnBoard }, ([card]) => pick([...chosen, card]),
                    card => drawn().includes(card) && !chosen.includes(card));
                };
                const payOrReturn = (cards: readonly CardObject[], index = 0, returned: CardObject[] = []): void => {
                    const card = cards[index];
                    if (!card) {
                        const moves = returned.map(card => {
                            const move = new GameEvent_ChangeCardZone(card, player.library);
                            move.putsOnTopOfLibrary = true;
                            return move;
                        });
                        if (moves.length) effect.performSimultaneous(moves);
                        return;
                    }
                    const putBack = (): void => payOrReturn(cards, index + 1, [...returned, card]);
                    if (player.life < 4) return putBack();
                    const choice = {
                        kind: ResolutionChoiceKind.Option as const, player, sourceName: source.name,
                        prompt: `Pay 4 life or return ${card.name} to the top of the library.`,
                        options: ["Pay 4 life", "Put on top"], submit: (actor: typeof player, selection: number) =>
                            game.submitResolutionChoice(choice, actor, () => selection === 1 || (selection === 0 && player.life >= 4), () => {
                                if (selection === 1) putBack();
                                else {
                                    // CR 119.4: A player may pay life only if they have at least that much.
                                    player.life -= 4;
                                    payOrReturn(cards, index + 1, returned);
                                }
                            }),
                    };
                    game.openResolutionChoice(choice);
                };
                pick([]);
            });
        });
    }
}
