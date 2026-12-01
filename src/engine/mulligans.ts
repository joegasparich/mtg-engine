import type Game from "@engine/Game";
import { GameEvent_ChangeCardZone,GameEvent_DrawCards } from "@engine/events";
import { CardChoiceVisibility,OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";

export const openingHandSize = 7;

export function chooseOpeningHands(game: Game, begin: () => void) {
    // Finish the human seat's opening hand before offering any decision to the AI seat.
    const choose = (seat: number, mulligans: number): void => {
        const player = game.players[seat];
        if (!player) return begin();
        const hand = [...player.hand.objects];
        const bottomCount = Math.min(mulligans, hand.length);
        const keepCount = hand.length - bottomCount;
        const nextPlayer = () => choose(seat + 1, 0);
        const keep = () => {
            if (!bottomCount) return nextPlayer();
            game.requestResolutionChoice({
                player, sourceName: "Opening hand", visibility: CardChoiceVisibility.Private,
                prompt: bottomCount === 1 ? "Choose one card to put on the bottom of your library."
                    : `Choose ${bottomCount} cards for the bottom of your library, in the order you want to draw them.`,
                options: hand, count: bottomCount,
            }, cards => {
                gameEventManager.addEvents(cards.map(card => new GameEvent_ChangeCardZone(card, player.library, { bottomOfLibrary: true })));
                gameEventManager.continueResolution(nextPlayer);
            });
        };
        // CR 103.5: Redraw seven each time. Choosing the bottom cards can wait until the final keep
        // because another mulligan shuffles all seven back into the library.
        if (!keepCount) return keep();
        game.requestOptionalChoice({
            player, sourceName: "Opening hand",
            prompt: `Keep ${keepCount} or redraw seven and keep ${keepCount - 1}?`,
            declineLabel: `Keep ${keepCount}`, acceptLabel: "Mulligan",
        }, decision => {
            if (decision === OptionalDecision.Decline) return keep();
            gameEventManager.addEvents(hand.map(card => new GameEvent_ChangeCardZone(card, player.library)));
            gameEventManager.continueResolution(() => {
                player.library.shuffle();
                gameEventManager.addEvent(new GameEvent_DrawCards(player, openingHandSize));
            });
            gameEventManager.continueResolution(() => choose(seat, mulligans + 1));
        });
    };
    choose(0, 0);
}
