import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DrawCard,GameEvent_DrawCards } from "@engine/events";
import { game } from "@engine/Game";
import type { CardObject } from "@engine/GameObject";
import { type GrammarKey,resolveAbilityGrammar } from "../../index";
import { RegisterAbilityPart } from "../../registry";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_DrawCards extends AbilityPart_Effect {
    playersFrom: string;
    saveAs?: GrammarKey;
    outSignal?: string;
    count: number | GrammarKey = 1;

    perform(effect: OneShotEffect) {
        const count = typeof this.count === "number" ? this.count : resolveAbilityGrammar(this.count, this.ability);
        const draws = typeof count === "number" && Number.isSafeInteger(count) && count > 0
            ? this.draw(effect, count) : [];
        if (this.saveAs || this.outSignal) effect.continueResolution(() => {
            // CR 121.6c: A replacement draw is a different event, so its card is absent here.
            if (this.saveAs) this.ability.slate[this.saveAs] = draws.flatMap((event): CardObject[] =>
                event instanceof GameEvent_DrawCards ? event.drawnCards : event.drawnCard ? [event.drawnCard] : []);
            if (this.outSignal) this.ability.fireSignal(this.outSignal);
        });
    }

    private draw(effect: OneShotEffect, count: number) {
        // CR 121.2c: Each selected player finishes their draws in active-player-first turn order.
        const selected = new Set(this.ability.slate[this.playersFrom]);
        const players = game.turnOrder().filter(player => selected.has(player));
        return players.map(player => {
            const event = count === 1 ? new GameEvent_DrawCard(player) : new GameEvent_DrawCards(player, count);
            if (players.length === 1 && !this.saveAs && !this.outSignal)
                effect.emit(event);
            else
                effect.continueResolution(() => effect.emit(event));
            return event;
        });
    }
}
