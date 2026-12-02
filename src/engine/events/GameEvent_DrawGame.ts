import { game } from "@engine/Game";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_DrawGame extends GameEvent {
    type = GameEventType.DrawGame;
    label = "The game is a draw";

    perform(record: AppendGameRecord) {
        // CR 104.4c: An effect can end the game in a draw without any player losing.
        if (game.isOver) return false;
        game.drawn = true;
        record({ type: GameRecordType.GameDrawn });
        return true;
    }
}
