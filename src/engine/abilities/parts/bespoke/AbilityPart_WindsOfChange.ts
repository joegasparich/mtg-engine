import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_DrawCards } from "@engine/events/GameEvent_DrawCard";
import { game } from "@engine/Game";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_WindsOfChange extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const players = game.remainingPlayers;
        const hands = players.map(player => [...player.hand.objects]);
        const moves = hands.map((cards, index) => cards.map(card => new GameEvent_ChangeCardZone(card, players[index].library)));
        effect.performSimultaneous(moves.flat());
        effect.continueResolution(() => {
            for (const player of players) player.library.shuffle();
            // CR 121.2c: Players complete their draws in active-player turn order.
            for (const player of game.turnOrder()) {
                const index = players.indexOf(player);
                if (index < 0) continue;
                const count = moves[index].filter(move => move.newObject && move.newZone === player.library).length;
                if (count) effect.continueResolution(() => effect.emit(new GameEvent_DrawCards(player, count)));
            }
        });
    }
}
