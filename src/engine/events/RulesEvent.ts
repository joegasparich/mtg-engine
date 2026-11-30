import type { CardObject,Permanent,Spell } from "@engine/GameObject";
import type { CounterHolder,CounterKind } from "@engine/Counters";
import type { GameEvent_ChangeCounters } from "./GameEvent_ChangeCounters";
import type Player from "@engine/Player";
import type { Zone } from "@engine/Zone";
import type { GameEvent_ChangeCardZone } from "./GameEvent_ChangeCardZone";
import type { GameLossReason } from "./GameEvent_LoseGame";
import type { DamageRecipient,GameEvent_DealDamage } from "./GameEvent_DealDamage";
import type { GameEvent } from "./GameEventManager";
import type { CardState } from "@engine/CardState";
import type { Ability } from "@engine/abilities/Ability";

export enum RulesEventType {
    AbilityActivated = "AbilityActivated",
    Attacks = "Attacks",
    BecomesBlockedBy = "BecomesBlockedBy",
    BecomesTapped = "BecomesTapped",
    ZoneChanged = "ZoneChanged",
    SpellCopied = "SpellCopied",
    DamageDealt = "DamageDealt",
    LifeGained = "LifeGained",
    PlayerLost = "PlayerLost",
    CountersPut = "CountersPut",
    CountersRemoved = "CountersRemoved",
}

interface AbilityActivated {
    readonly type: RulesEventType.AbilityActivated;
    readonly player: Player;
    readonly ability: Ability;
}

export interface DamageDealt {
    readonly type: RulesEventType.DamageDealt;
    readonly source: CardObject;
    readonly recipient: DamageRecipient;
    readonly amount: number;
    readonly cause: GameEvent_DealDamage;
}

export interface ZoneChanged {
    readonly type: RulesEventType.ZoneChanged;
    readonly before: CardState;
    readonly after: CardState;
    readonly oldObject: CardObject;
    readonly oldZone?: Zone;
    readonly newObject: CardObject;
    readonly newZone: Zone;
    readonly cause: GameEvent_ChangeCardZone;
}

interface SpellCopied {
    readonly type: RulesEventType.SpellCopied;
    readonly original: Spell;
    readonly copy: Spell;
}

interface BecomesTapped {
    readonly type: RulesEventType.BecomesTapped;
    readonly permanent: Permanent;
}

interface Attacks {
    readonly type: RulesEventType.Attacks;
    readonly attacker: Permanent;
    readonly defender: Player;
}

interface BecomesBlockedBy {
    readonly type: RulesEventType.BecomesBlockedBy;
    readonly attacker: Permanent;
    readonly blocker: Permanent;
    readonly combatNumber: number;
}

interface LifeGained {
    readonly type: RulesEventType.LifeGained;
    readonly player: Player;
    readonly amount: number;
}

interface PlayerLost {
    readonly type: RulesEventType.PlayerLost;
    readonly player: Player;
    readonly reason: GameLossReason;
}

interface CounterChange {
    readonly holder: CounterHolder;
    readonly kind: CounterKind;
    readonly amount: number;
    readonly cause: GameEvent_ChangeCounters;
}

type CountersChanged = CounterChange & (
    { readonly type: RulesEventType.CountersPut } | { readonly type: RulesEventType.CountersRemoved }
);

export type RulesEvent = AbilityActivated | CountersChanged | ZoneChanged | SpellCopied | BecomesTapped | Attacks | BecomesBlockedBy | DamageDealt | LifeGained | PlayerLost;
type EventOfType<T extends RulesEventType> = Extract<RulesEvent, { type: T }>;
export type PendingRulesEvent = RulesEvent | (() => RulesEvent);
export type RecordRulesEvent = (event: PendingRulesEvent) => void;
export type RulesBatchListener = (events: readonly RulesEvent[]) => void;
type PrepareListener = (actions: readonly GameEvent[]) => RulesBatchListener | undefined;

function hasType<T extends RulesEventType>(event: RulesEvent, type: T): event is EventOfType<T> {
    return event.type === type;
}

export class RulesEventStream {
    private readonly listeners = new Set<RulesBatchListener>();
    private readonly applicationListeners = new Set<RulesBatchListener>();
    private readonly preparations = new Set<PrepareListener>();

    private readonly batches: (readonly RulesEvent[])[] = [];

    get batchesThisTurn(): readonly (readonly RulesEvent[])[] { return this.batches; }

    eventsThisTurn<T extends RulesEventType>(type: T): EventOfType<T>[] {
        return this.batches.flatMap(batch => batch.filter(event => hasType(event, type)));
    }

    startTurn() {
        this.batches.length = 0;
    }

    reset() {
        this.startTurn();
        this.listeners.clear();
        this.preparations.clear();
    }

    // CR 700.1, 603.2c: A trigger can match individual occurrences or the whole simultaneous event.
    onBatch(listener: RulesBatchListener) {
        const notify: RulesBatchListener = events => listener(events);
        this.listeners.add(notify);
        return () => { this.listeners.delete(notify); };
    }

    on<T extends RulesEventType>(type: T, listener: (event: EventOfType<T>) => void,
        options?: { acrossGames?: boolean; matches?: (event: EventOfType<T>) => boolean }) {
        const listeners = options?.acrossGames ? this.applicationListeners : this.listeners;
        const notify: RulesBatchListener = events => {
            for (const event of events) {
                if (hasType(event, type) && options?.matches?.(event) !== false)
                    listener(event);
            }
        };
        listeners.add(notify);
        return () => { listeners.delete(notify); };
    }

    beforeBatch(prepare: PrepareListener) {
        this.preparations.add(prepare);
        return () => { this.preparations.delete(prepare); };
    }

    capture(actions: readonly GameEvent[]) {
        return [...this.preparations].map(prepare => prepare(actions)).filter(notify => notify !== undefined);
    }

    publish(events: readonly RulesEvent[], captured: readonly RulesBatchListener[]) {
        if (!events.length) return;
        this.batches.push(events);
        // CR 603.10: Usually the listeners in effect after the event see it, including newly entered permanents.
        for (const notify of [...captured, ...this.listeners, ...this.applicationListeners])
            notify(events);
    }
}
