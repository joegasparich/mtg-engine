import { actionResult,afterSuccess } from "@engine/ActionResult";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager,{ GameEvent,GameEventType } from "@engine/events/GameEventManager";
import type { CardObject } from "@engine/GameObject";
import Player from "@engine/Player";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";
import { game } from "@engine/Game";
import type { Ability } from "@engine/abilities";

export class GameEvent_DrawCard extends GameEvent {
    type = GameEventType.DrawCard;
    drawnCard?: CardObject;

    constructor(readonly player: Player, readonly appliedReplacements: ReadonlySet<Ability> = new Set()) {
        super();
        this.label = `Player ${this.player.id} drawing card from library`;
    }

    perform(record: AppendGameRecord) {
        // 121.1: Read the top card when this individual draw happens.
        if (this.player.lossReason !== undefined) return false;
        const top = this.player.library.getTopCard();
        if (!top) {
            // CR 121.4: The loss is checked after the resolving spell or ability finishes.
            this.player.attemptedDrawFromEmptyLibrary = true;
            return false;
        }

        const move = new GameEvent_ChangeCardZone(top, this.player.hand);
        move.effect = this.effect;
        return afterSuccess(actionResult(finish => gameEventManager.performImmediate(move, finish)), () => {
            if (!move.newObject || move.newZone !== this.player.hand) return false;
            this.drawnCard = move.newObject;
            this.label = `Player ${this.player.id} drew ${top.logName} from library`;
            record({ type: GameRecordType.CardDrawn, player: this.player, card: this.drawnCard, step: game.currentStepIndex });
            return true;
        });
    }
}

export class GameEvent_DrawCards extends GameEvent {
    type = GameEventType.DrawCards;
    readonly drawnCards: CardObject[] = [];

    constructor(readonly player: Player, readonly count: number) {
        super();
        this.label = `Player ${player.id} instructed to draw ${count} cards`;
    }

    perform(): boolean {
        if (!Number.isInteger(this.count) || this.count <= 0)
            return false;

        // 121.2–121.2a: Check the whole instruction first, then check each draw separately.
        let remaining = this.count;
        const drawNext = () => {
            const draw = new GameEvent_DrawCard(this.player);
            draw.effect = this.effect;
            draw.then(() => {
                if (draw.drawnCard) this.drawnCards.push(draw.drawnCard);
            });
            gameEventManager.performImmediate(draw);

            // Finish this draw and its follow-ups before beginning the next one.
            if (--remaining > 0)
                gameEventManager.continueResolution(drawNext);
        };
        gameEventManager.continueResolution(drawNext);
        return true;
    }
}
