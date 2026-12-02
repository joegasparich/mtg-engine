import type { CardObject,Permanent,Spell,StackAbility,TriggeredStackAbility } from "@engine/GameObject";
import type { CounterHolder,CounterKind } from "@engine/Counters";
import type { GameEvent_ChangeCounters } from "./GameEvent_ChangeCounters";
import type Player from "@engine/Player";
import type { Zone } from "@engine/Zone";
import type { DiscardCause,GameEvent_ChangeCardZone } from "./GameEvent_ChangeCardZone";
import type { GameLossReason } from "./GameEvent_LoseGame";
import type { DamageRecipient,GameEvent_DealDamage } from "./GameEvent_DealDamage";
import type { GameEvent } from "./GameEventManager";
import type { CardState } from "@engine/CardState";
import type { Ability } from "@engine/abilities/Ability";
import type { ManaAmount,ManaPaymentCost } from "@engine/mana";
import type { ActionTarget } from "@engine/actions/PlayerActionManager";
import type { GameEvent_ActivateAbility } from "./GameEvent_ActivateAbility";
import type { CoinSide } from "./GameEvent_CoinFlipped";
import type { CardType } from "~/defs";
import type { StepIndex } from "@engine/Step";

export enum GameRecordType {
    LandPlayed = "LandPlayed",
    SpellCast = "SpellCast",
    TurnStarted = "TurnStarted",
    AbilityActivated = "AbilityActivated",
    TriggerTargetsChosen = "TriggerTargetsChosen",
    Attacks = "Attacks",
    AttacksUnblocked = "AttacksUnblocked",
    BecomesBlocked = "BecomesBlocked",
    BecomesBlockedBy = "BecomesBlockedBy",
    TappedForMana = "TappedForMana",
    TurnedFaceUp = "TurnedFaceUp",
    BecomesUntapped = "BecomesUntapped",
    BecomesTapped = "BecomesTapped",
    PhasedOut = "PhasedOut",
    PhasedIn = "PhasedIn",
    ZoneChanged = "ZoneChanged",
    CardDrawn = "CardDrawn",
    CardRevealed = "CardRevealed",
    CardDiscarded = "CardDiscarded",
    SpellCopied = "SpellCopied",
    DamageDealt = "DamageDealt",
    LifeGained = "LifeGained",
    ObjectLeftGame = "ObjectLeftGame",
    PlayerLost = "PlayerLost",
    GameDrawn = "GameDrawn",
    CountersPut = "CountersPut",
    CountersRemoved = "CountersRemoved",
    CoinFlipped = "CoinFlipped",
}

interface LandPlayed {
    readonly type: GameRecordType.LandPlayed;
    readonly player: Player;
    readonly land: CardObject;
}

interface TurnStarted {
    readonly type: GameRecordType.TurnStarted;
    readonly player: Player;
    readonly controlledPermanents: readonly CardState[];
}

interface AbilityActivated {
    readonly type: GameRecordType.AbilityActivated;
    readonly player: Player;
    readonly ability: Ability;
    readonly sourceName: string;
    readonly sourceState: CardState;
    readonly tapsSource: boolean;
    readonly targets: readonly ActionTarget[];
    readonly stackAbility?: StackAbility;
}

export interface DamageDealt {
    readonly type: GameRecordType.DamageDealt;
    readonly source: CardObject;
    readonly sourceName: string;
    readonly sourceTypes: readonly CardType[];
    readonly recipient: DamageRecipient;
    readonly amount: number;
    readonly cause: GameEvent_DealDamage;
}

export interface ZoneChanged {
    readonly type: GameRecordType.ZoneChanged;
    readonly before: CardState;
    readonly after: CardState;
    readonly oldObject: CardObject;
    readonly oldZone?: Zone;
    readonly newObject: CardObject;
    readonly newZone: Zone;
    readonly cause: GameEvent_ChangeCardZone;
}

interface CardDiscarded {
    readonly type: GameRecordType.CardDiscarded;
    readonly player: Player;
    readonly cause: DiscardCause;
    readonly effectController?: Player;
    // CR 701.9c: An unrevealed discard into a hidden zone has undefined characteristics.
    readonly card?: CardObject;
}

export interface CardRevealed {
    readonly type: GameRecordType.CardRevealed;
    readonly card: CardObject;
    readonly name: string;
    readonly faceDownDescription?: string;
}

export interface CoinFlipped {
    readonly type: GameRecordType.CoinFlipped;
    readonly player: Player;
    readonly sourceName: string;
    readonly called: CoinSide;
    readonly result: CoinSide;
}

interface SpellCopied {
    readonly type: GameRecordType.SpellCopied;
    readonly original: Spell;
    readonly copy: Spell;
}

interface SpellCast {
    readonly type: GameRecordType.SpellCast;
    readonly player: Player;
    readonly spell: Spell;
    readonly manaPayment?: { readonly spent: ManaAmount; readonly cost: ManaPaymentCost };
}

interface TappedForMana {
    readonly type: GameRecordType.TappedForMana;
    readonly permanent: Permanent;
    readonly player: Player;
    readonly mana: Readonly<ManaAmount>;
    readonly cause: GameEvent_ActivateAbility;
}

type PermanentStatusChanged = { readonly permanent: Permanent } & (
    { readonly type: GameRecordType.TurnedFaceUp }
    | { readonly type: GameRecordType.BecomesTapped }
    | { readonly type: GameRecordType.BecomesUntapped }
);

type PhasingChanged = { readonly permanent: Permanent; readonly tapped: boolean } & (
    { readonly type: GameRecordType.PhasedOut } | { readonly type: GameRecordType.PhasedIn }
);

interface Attacks {
    readonly combatNumber: number;
    readonly type: GameRecordType.Attacks;
    readonly attacker: Permanent;
    readonly defender: Player;
}

interface AttacksUnblocked {
    readonly type: GameRecordType.AttacksUnblocked;
    readonly attacker: Permanent;
    readonly defender: Player;
    readonly combatNumber: number;
}

interface BecomesBlockedBy {
    readonly type: GameRecordType.BecomesBlockedBy;
    readonly attacker: Permanent;
    readonly attackerController: Player;
    readonly blocker: Permanent;
    readonly combatNumber: number;
}

interface BecomesBlocked {
    readonly type: GameRecordType.BecomesBlocked;
    readonly attacker: Permanent;
    readonly combatNumber: number;
}

interface LifeGained {
    readonly type: GameRecordType.LifeGained;
    readonly player: Player;
    readonly amount: number;
}

interface PlayerLost {
    readonly type: GameRecordType.PlayerLost;
    readonly player: Player;
    readonly reason: GameLossReason;
}

interface CounterChange {
    readonly holder: CounterHolder;
    readonly kind: CounterKind;
    readonly amount: number;
    readonly total: number;
    readonly cause: GameEvent_ChangeCounters;
}

type CountersChanged = CounterChange & (
    { readonly type: GameRecordType.CountersPut } | { readonly type: GameRecordType.CountersRemoved }
);

export type GameRecord = CardDiscarded | CardRevealed | CoinFlipped | LandPlayed | TurnStarted | AbilityActivated | CountersChanged | ZoneChanged
    | { readonly type: GameRecordType.CardDrawn; readonly player: Player; readonly card: CardObject; readonly step: StepIndex }
    | { readonly type: GameRecordType.GameDrawn }
    | { readonly type: GameRecordType.TriggerTargetsChosen; readonly trigger: TriggeredStackAbility }
    | { readonly type: GameRecordType.ObjectLeftGame; readonly object: CardObject; readonly zone: Zone; readonly wasPhasedOut: boolean }
    | SpellCast | SpellCopied | TappedForMana | PermanentStatusChanged | PhasingChanged | Attacks | AttacksUnblocked | BecomesBlocked | BecomesBlockedBy | DamageDealt | LifeGained | PlayerLost;
type RecordOfType<T extends GameRecordType> = Extract<GameRecord, { type: T }>;
export type PendingGameRecord = GameRecord | (() => GameRecord);
export type AppendGameRecord = (record: PendingGameRecord) => void;
export type GameRecordBatchListener = (records: readonly GameRecord[]) => void;
type PrepareListener = (actions: readonly GameEvent[]) => GameRecordBatchListener | undefined;

function hasType<T extends GameRecordType>(record: GameRecord, type: T): record is RecordOfType<T> {
    return record.type === type;
}

export class GameRecordStream {
    private readonly listeners = new Set<GameRecordBatchListener>();
    private readonly applicationListeners = new Set<GameRecordBatchListener>();
    private readonly preparations = new Set<PrepareListener>();

    private readonly batches: (readonly GameRecord[])[] = [];
    private previousTurns = new WeakMap<Player, readonly (readonly GameRecord[])[]>();
    private turnPlayer?: Player;

    get batchesThisTurn(): readonly (readonly GameRecord[])[] { return this.batches; }

    thisTurn<T extends GameRecordType>(type: T): RecordOfType<T>[] {
        return this.batches.flatMap(batch => batch.filter(record => hasType(record, type)));
    }

    lastTurn<T extends GameRecordType>(player: Player, type: T): RecordOfType<T>[] {
        return this.previousTurns.get(player)?.flatMap(batch => batch.filter(record => hasType(record, type))) ?? [];
    }

    startTurn(player?: Player) {
        if (this.turnPlayer) this.previousTurns.set(this.turnPlayer, this.batches.slice());
        this.turnPlayer = player;
        this.batches.length = 0;
    }

    reset() {
        this.startTurn();
        this.previousTurns = new WeakMap();
        this.listeners.clear();
        this.preparations.clear();
    }

    // CR 700.1, 603.2c: A trigger can match individual occurrences or the whole simultaneous event.
    onBatch(listener: GameRecordBatchListener) {
        const notify: GameRecordBatchListener = records => listener(records);
        this.listeners.add(notify);
        return () => { this.listeners.delete(notify); };
    }

    on<T extends GameRecordType>(type: T, listener: (record: RecordOfType<T>) => void,
        options?: { acrossGames?: boolean; matches?: (record: RecordOfType<T>) => boolean }) {
        const listeners = options?.acrossGames ? this.applicationListeners : this.listeners;
        const notify: GameRecordBatchListener = records => {
            for (const record of records) {
                if (hasType(record, type) && options?.matches?.(record) !== false)
                    listener(record);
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

    publish(records: readonly GameRecord[], captured: readonly GameRecordBatchListener[]) {
        if (!records.length) return;
        this.batches.push(records);
        // CR 603.10: Usually the listeners in effect after the event see it, including newly entered permanents.
        for (const notify of [...captured, ...this.listeners, ...this.applicationListeners])
            notify(records);
    }
}
