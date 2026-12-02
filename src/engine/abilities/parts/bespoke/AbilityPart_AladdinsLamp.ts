import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ContinuousEffectKind,type OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DrawCard } from "@engine/events/GameEvent_DrawCard";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { shuffleArray } from "@utility/arrayUtility";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_AladdinsLamp extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { controller: player, source, slate } = this.ability;
        const x = slate.X?.[0];
        if (!player || typeof x !== "number" || x < 1) return;

        const end = gameEventManager.effects.startContinuous(this.ability, {
            kind: ContinuousEffectKind.EventCheck,
            playerOrdered: check => {
                if (!(check.event instanceof GameEvent_DrawCard) || check.event.player !== player) return;
                // CR 121.6c: The replacement's draw is distinct from the one it replaces.
                const draw = new GameEvent_DrawCard(player);
                draw.effect = effect;
                check.replace(draw, {
                    player, label: `Choose a card to draw with ${source.logName}`,
                    // Arrange the library before checking for replacements of the new draw.
                    confirm: resume => this.arrangeLibrary(player, x, () => resume(true)),
                    onApply: endReplacement,
                });
            },
        });
        const cancelCleanup = gameEventManager.onGamePerformed(GameEventType.Cleanup, endReplacement, { once: true });
        function endReplacement() {
            cancelCleanup();
            end();
        }
    }

    private arrangeLibrary(player: Player, x: number, finish: () => void) {
        const { library } = player;
        const cards = library.getTopXCards(x);
        if (!cards.length) return finish();

        const sourceName = this.ability.source.name;
        if (cards.length === 1) {
            game.requestResolutionChoice({
                player, sourceName, options: cards, prompt: "Look at the top card of your library.", count: 0,
                lookAtOptions: true, presentation: CardChoicePresentation.Look, visibility: CardChoiceVisibility.Private,
            }, finish);
            return;
        }
        game.requestResolutionChoice({
            player, sourceName, prompt: "Choose the card to leave on top.",
            options: cards.toReversed(), count: 1, lookAtOptions: true,
            presentation: CardChoicePresentation.SingleCardList, visibility: CardChoiceVisibility.Private,
        }, ([chosen]) => {
            if (chosen) {
                // CR 401.2: Reordering one library preserves the identity of its cards.
                const bottom = cards.filter(card => card !== chosen);
                shuffleArray(bottom);
                library.objects.splice(library.objects.length - cards.length, cards.length, chosen);
                library.objects.unshift(...bottom);
            }
            finish();
        });
    }
}
