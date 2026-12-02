import type Player from "@engine/Player";
import { GameEvent_Log,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export enum CoinSide {
    Heads = "Heads",
    Tails = "Tails",
}

export class GameEvent_CoinFlipped extends GameEvent_Log {
    constructor(readonly player: Player, readonly sourceName: string, readonly called: CoinSide, readonly result: CoinSide) {
        super(GameEventType.Log,
            `${player.name} called ${called} for ${sourceName}. The coin landed ${result}. ${player.name} ${called === result ? "won" : "lost"} the flip.`);
    }

    perform(record: AppendGameRecord): boolean {
        const { player, sourceName, called, result } = this;
        record({ type: GameRecordType.CoinFlipped, player, sourceName, called, result });
        return true;
    }
}
