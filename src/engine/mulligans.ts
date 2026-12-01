import type Game from "@engine/Game";
import type Player from "@engine/Player";
import { GameEvent_ChangeCardZone,GameEvent_DrawCards } from "@engine/events";
import { CardChoiceVisibility,OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";

export const openingHandSize = 7;

export function chooseOpeningHands(game: Game, begin: () => void) {
    // CR 103.5c: The first multiplayer mulligan is free.
    const freeMulligans = game.players.length > 2 ? 1 : 0;
    const round = (players: Player[], mulligans: number) => {
        const redraw = new Set<Player>();
        const bottomCount = Math.max(0, mulligans - freeMulligans);
        for (const player of players) {
            const hand = [...player.hand.objects];
            const bottom = Math.min(bottomCount, hand.length);
            const keep = () => {
                if (!bottom) return;
                game.requestResolutionChoice({
                    player, sourceName: "Opening hand", visibility: CardChoiceVisibility.Private,
                    prompt: bottom === 1 ? "Choose one card to put on the bottom of your library."
                        : `Choose ${bottom} cards for the bottom of your library, in the order you want to draw them.`,
                    options: hand, count: bottom,
                }, cards => gameEventManager.addEvents(cards.map(card =>
                    new GameEvent_ChangeCardZone(card, player.library, { bottomOfLibrary: true }))));
            };
            const keepCount = hand.length - bottom;
            if (!keepCount) { keep(); continue; }
            const nextKeep = hand.length - Math.max(0, mulligans + 1 - freeMulligans);
            game.requestOptionalChoice({
                player, sourceName: "Opening hand",
                prompt: `Keep ${keepCount} or redraw seven and keep ${nextKeep}?`,
                declineLabel: `Keep ${keepCount}`, acceptLabel: "Mulligan",
            }, decision => {
                if (decision === OptionalDecision.Accept) redraw.add(player);
                else keep();
            });
        }
        // CR 103.5: Resolve redraws together once everyone has answered this round.
        gameEventManager.continueResolution(() => {
            const next = players.filter(player => redraw.has(player));
            if (!next.length) return begin();
            gameEventManager.addEvents(next.flatMap(player => player.hand.objects.map(card => new GameEvent_ChangeCardZone(card, player.library))));
            gameEventManager.continueResolution(() => {
                for (const player of next) player.library.shuffle();
                gameEventManager.addEvents(next.map(player => new GameEvent_DrawCards(player, openingHandSize)));
            });
            gameEventManager.continueResolution(() => round(next, mulligans + 1));
        });
    };
    round(game.turnOrder(), 0);
}
