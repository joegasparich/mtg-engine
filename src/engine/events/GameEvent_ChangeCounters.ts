import { type CounterHolder,type CounterKind,CounterOperation,countersOn,setCounterCount } from "@engine/Counters";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";

export class GameEvent_CheckCounterLimit extends GameEvent {
    type = GameEventType.CheckCounterLimit;
    label = "";
    limit = Infinity;

    constructor(readonly holder: CounterHolder, readonly kind: CounterKind) { super(); }
}

export class GameEvent_ChangeCounters extends GameEvent {
    type = GameEventType.ChangeCounters;

    constructor(readonly holder: CounterHolder, readonly kind: CounterKind, readonly operation: CounterOperation,
        readonly amount: number) {
        super();
        const name = holder instanceof Player ? `Player ${holder.id}` : holder.logName;
        this.label = `${operation} ${amount} ${kind} counter${amount === 1 ? "" : "s"} ${operation === CounterOperation.Put ? "on" : "from"} ${name}`;
    }

    perform(record: AppendGameRecord): boolean {
        const { holder, kind, amount } = this;
        if (!Number.isSafeInteger(amount) || amount <= 0
            || (holder instanceof Player ? !game.remainingPlayers.includes(holder) : !holder.zone || holder.retired))
            return false;

        const putting = this.operation === CounterOperation.Put;
        const previous = countersOn(holder).get(kind) ?? 0;
        // 609.3: An instruction to remove counters removes as many as possible.
        const limit = new GameEvent_CheckCounterLimit(holder, kind);
        if (putting) gameEventManager.checkEvent(limit);
        // CR 122.6: Check the new total for each counter placement, including simultaneous placements.
        const changed = putting ? Math.max(0, Math.min(amount, limit.limit - previous)) : Math.min(amount, previous);
        const total = putting ? previous + changed : previous - changed;
        if (!changed || !Number.isSafeInteger(total)) return false;

        setCounterCount(holder, kind, total, putting ? gameEventManager.effects.layers.nextTimestamp() : undefined);
        record({ type: putting ? GameRecordType.CountersPut : GameRecordType.CountersRemoved,
            holder, kind, amount: changed, total, cause: this });
        return true;
    }
}
