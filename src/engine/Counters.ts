import type { TimedEffect } from "@engine/effects/Layers";
import { statModifier } from "@engine/effects/PowerToughness";
import { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";
import { CardType } from "~/defs";

export enum CounterKind {
    Charge = "charge",
    Hatchling = "hatchling",
    Matrix = "matrix",
    Pin = "pin",
    Pupa = "pupa",
    Dream = "dream",
    Carrion = "carrion",
    Glyph = "glyph",
    Intervention = "intervention",
    Sleep = "sleep",
    Corpse = "corpse",
    Doom = "doom",
    Mire = "mire",
    MinusOneMinusOne = "-1/-1",
    MinusZeroMinusOne = "-0/-1",
    MinusZeroMinusTwo = "-0/-2",
    Poison = "poison",
    Scream = "scream",
    PlusOnePlusZero = "+1/+0",
    PlusOnePlusOne = "+1/+1",
    Vitality = "vitality",
    Wind = "wind",
}

export enum CounterOperation {
    Put = "Put",
    Remove = "Remove",
}

export type CounterHolder = CardObject | Player;

// 122.2: Key counters by rules object. A zone change creates a fresh object and no removal event.
const counts = new WeakMap<CounterHolder, ReadonlyMap<CounterKind, number>>();
const empty: ReadonlyMap<CounterKind, number> = new Map();
const statEffects = new WeakMap<CardObject, Map<CounterKind, TimedEffect>>();
const statChanges: Partial<Record<CounterKind, readonly [number, number]>> = {
    [CounterKind.MinusOneMinusOne]: [-1, -1],
    [CounterKind.MinusZeroMinusOne]: [0, -1],
    [CounterKind.MinusZeroMinusTwo]: [0, -2],
    [CounterKind.PlusOnePlusZero]: [1, 0],
    [CounterKind.PlusOnePlusOne]: [1, 1],
};

export function countersOn(holder: CounterHolder) { return counts.get(holder) ?? empty; }
export function counterStatEffects(card: CardObject) { return statEffects.get(card)?.values(); }

// Called by a committed counter event. Keep the snapshot immutable for readers and last known information.
export function setCounterCount(holder: CounterHolder, kind: CounterKind, total: number, placementTimestamp?: number) {
    const next = new Map(countersOn(holder));
    if (total) next.set(kind, total);
    else next.delete(kind);
    counts.set(holder, next);

    const stats = statChanges[kind];
    if (!(holder instanceof CardObject) || !stats) return;
    let effects = statEffects.get(holder);
    if (!effects) statEffects.set(holder, effects = new Map());
    if (!total) {
        effects.delete(kind);
        return;
    }
    // 122.1a, 613.4c, 613.7c: Apply in layer 7c. Only placement refreshes the timestamp.
    const timestamp = placementTimestamp ?? effects.get(kind).timestamp();
    effects.set(kind, { select: () => holder.hasType(CardType.Creature) ? [holder] : [],
        changes: [statModifier(() => [total * stats[0], total * stats[1]])], timestamp: () => timestamp });
}
