import type { TimedEffect } from "@engine/effects/Layers";
import { statModifier } from "@engine/effects/PowerToughness";
import { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";
import { CardType } from "~/defs";

export enum CounterKind {
    Corpse = "corpse",
    PlusOnePlusOne = "+1/+1",
    Vitality = "vitality",
}

export enum CounterOperation {
    Put = "Put",
    Remove = "Remove",
}

export type CounterHolder = CardObject | Player;

// 122.2: Key counters by rules object. A zone change creates a fresh object and no removal event.
const counts = new WeakMap<CounterHolder, ReadonlyMap<CounterKind, number>>();
const empty: ReadonlyMap<CounterKind, number> = new Map();
const statEffects = new WeakMap<CardObject, TimedEffect>();

export function countersOn(holder: CounterHolder) { return counts.get(holder) ?? empty; }
export function counterStatEffect(card: CardObject) { return statEffects.get(card); }

// Called by a committed counter event. Keep the snapshot immutable for readers and last known information.
export function setCounterCount(holder: CounterHolder, kind: CounterKind, total: number, placementTimestamp?: number) {
    const next = new Map(countersOn(holder));
    if (total) next.set(kind, total);
    else next.delete(kind);
    counts.set(holder, next);

    if (kind !== CounterKind.PlusOnePlusOne || !(holder instanceof CardObject)) return;
    if (!total) {
        statEffects.delete(holder);
        return;
    }
    // 122.1a, 613.4c, 613.7c: Apply in layer 7c. Only placement refreshes the timestamp.
    const timestamp = placementTimestamp ?? statEffects.get(holder).timestamp();
    statEffects.set(holder, { select: () => holder.hasType(CardType.Creature) ? [holder] : [],
        changes: [statModifier(() => [total, total])], timestamp: () => timestamp });
}
