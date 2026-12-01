import type { Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import { GameEvent_UntapCard } from "./GameEvent_UntapCard";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";

export class GameEvent_UntapForTurn extends GameEvent {
    type = GameEventType.UntapForTurn;

    constructor(readonly player: Player, public candidates: readonly Permanent[] = player.battlefield.objects) {
        super();
        this.label = `Player ${player.id} untap step`;
    }

    get tappedPermanents(): Permanent[] {
        return this.candidates.filter(card => card.tapped && card.zone === this.player.battlefield);
    }

    perform(): boolean {
        // CR 502.3: All permanents selected for the turn-based untap untap simultaneously.
        gameEventManager.performSimultaneous(this.tappedPermanents.map(card => new GameEvent_UntapCard(card)));
        return true;
    }
}
