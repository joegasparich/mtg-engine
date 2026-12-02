import { actionResult,type ActionResult } from "@engine/ActionResult";
import type { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";
import { ZoneKind } from "@engine/Zone";
import type { Ability } from "@engine/abilities";
import type { GameEvent_TapCard } from "./GameEvent_TapCard";
import type { DamagePreventionChoices } from "@engine/effects/DamagePrevention";
import { type CheckListener,type CheckRegistration,type CheckRemovalOverride,type CheckSource,type ContinuousEffect,EffectSystem,EventCheckPhase,type OneShotEffect } from "@engine/effects/EffectSystem";
import { type AppendGameRecord,type GameRecord,type GameRecordBatchListener,GameRecordStream,GameRecordType,type PendingGameRecord } from "./GameRecord";
import type { GameEvent_DealDamage } from "./GameEvent_DealDamage";
import type { GameEvent_GainLife } from "./GameEvent_GainLife";

export type { CheckSource,EventCheck,ReplacementCheck } from "@engine/effects/EffectSystem";

export enum GameEventType {
    All,
    Log,
    GoToNextStep,
    GoToStep,
    GoToNextPhase,
    GoToNextTurn,
    AddExtraTurn,
    BeginTurn,
    TurnStart,
    CheckStep,
    StepStart,
    StepEnd,
    CheckMaximumHandSize,
    Cleanup,
    Advance,
    PriorityChanged,
    CastSpell,
    CopySpell,
    CreateToken,
    LeaveGame,
    CeaseToExist,
    StackAbilityChanged,
    ChangeCardZone,
    ActivateAbility,
    TapCard,
    UntapCard,
    UntapForTurn,
    PhaseOut,
    PhaseIn,
    DrawCard,
    ReplaceDraw,
    RevealCard,
    DestroyPermanent,
    DeclareAttacker,
    BeginBlockerDeclaration,
    BlockersDeclared,
    DeclareBlocker,
    CheckLandSubtypeBlockRestriction,
    CheckBlockLimit,
    CheckCombatDeclarationLimit,
    CheckManaCost,
    CheckManaSpending,
    CheckTappedMana,
    CheckRequiredBlock,
    CheckRequiredAttack,
    CheckAttackBand,
    CheckCardRevealed,
    CheckPlayCard,
    CheckSummoningSickness,
    AttackersDeclared,
    BecomeBlocked,
    StartTargeting,
    PlayLand,
    CheckLandPlayLimit,
    SacrificePermanent,
    DiscardCard,
    RequestResolutionChoice,
    SubmitResolutionChoice,
    CheckCombatDamageAssignment,
    RequestCombatDamageChoice,
    SubmitCombatDamageChoice,
    CheckTarget,
    CheckAttachment,
    CheckControlChange,
    DealDamage,
    DamageLifeLoss,
    AddMana,
    AttachPermanent,
    DrawCards,
    RegeneratePermanent,
    TakeSpecialAction,
    LoseMana,
    GainLife,
    LoseGame,
    DrawGame,
    EnterUntapped,
    ChangeCounters,
    CheckCounterLimit,
    Counter,
}

export interface TimestampAssignment {
    card: CardObject;
    player: Player;
    destination?: ZoneKind;
    assign(timestamp: number): void;
}
type ChooseTimestamp = (player: Player, cards: CardObject[], next: (card: CardObject) => void) => void;
type OrderZone = (player: Player, zone: ZoneKind.Graveyard | ZoneKind.Library, cards: CardObject[], resume: () => void) => void;

export abstract class GameEvent {
    type: GameEventType;
    label: string;
    isAction = true;
    effect?: OneShotEffect;
    callback: () => void;

    get timestampAssignment(): TimestampAssignment | undefined { return undefined; }
    get preparation(): { player: Player; prepare(resume: (events: GameEvent[], before?: GameEvent[]) => void): void } | undefined { return undefined; }

    captureBeforeBatch?(): void;

    perform(_record: AppendGameRecord): ActionResult {
        return true;
    }
    then(callback: () => void) {
        this.callback = callback;
    }
}

export class GameEvent_Log extends GameEvent {
    isAction = false;

    constructor(type: GameEventType, label: string) {
        super();

        this.type = type;
        this.label = label;
    }
}

export class GameEvent_CheckControlChange extends GameEvent {
    type = GameEventType.CheckControlChange;
    label = "";

    constructor(readonly permanent: CardObject, readonly previousController: Player, readonly newController: Player) {
        super();
    }
}

export class GameEvent_DamageLifeLoss extends GameEvent {
    type = GameEventType.DamageLifeLoss;
    label = "";
    isAction = false;

    constructor(readonly player: Player, readonly amount: number, readonly simultaneousLifeGain: number) {
        super();
    }

    withAmount(amount: number): GameEvent_DamageLifeLoss {
        return new GameEvent_DamageLifeLoss(this.player, amount, this.simultaneousLifeGain);
    }

    perform(): boolean {
        if (this.amount <= 0 || this.player.lossReason !== undefined)
            return false;
        this.player.life -= this.amount;
        return true;
    }
}

type Listener = (event: GameEvent) => void;
type GameSubscription = { notify: Listener } | { capture: (pending: readonly GameEvent[]) => Listener };
type CapturedListeners = ReadonlyMap<GameEventType, readonly Listener[]>;

function isDamage(event: GameEvent): event is GameEvent_DealDamage {
    return event.type === GameEventType.DealDamage;
}

function isLifeGain(event: GameEvent): event is GameEvent_GainLife {
    return event.type === GameEventType.GainLife;
}

interface GameSubscriptionOptions<T extends GameEvent> {
    once?: boolean;
    matches?: (event: T) => boolean;
}

class GameEventManager {
    readonly records = new GameRecordStream();
    manualGraveyardOrdering = false;
    private simultaneousRecords?: { records: PendingGameRecord[]; captured: GameRecordBatchListener[] };
    readonly effects: EffectSystem = new EffectSystem(this, (player, options, resume) => this.choices.chooseEffect(player, options, resume),
        (permanent, previous, next) => this.checkEvent(new GameEvent_CheckControlChange(permanent, previous, next)));
    private readonly eventPerformedListenersByType = new Map<GameEventType, Set<Listener>>();
    private readonly gameListenersByType = new Map<GameEventType, Set<GameSubscription>>();
    private checkSource?: CheckSource;
    private readonly eventsResolvedCallback: (() => void)[] = [];
    private resolutionSteps: (() => void)[] = [];
    private readonly suspendedSteps: (() => void)[][] = [];
    private readonly idleCallbacks: (() => void)[] = [];
    private gameOver?: () => boolean;
    private settleState?: () => boolean;
    private waitingForChoice?: () => boolean;
    private advanceWhileIdle?: () => boolean;
    private choices: DamagePreventionChoices;
    private chooseTimestamp: ChooseTimestamp;
    private orderZone: OrderZone;
    private commitPending = false;
    private currentBatch: GameEvent[] = [];
    private afterBatch?: Set<() => void>;

    afterSimultaneousChanges(update: () => void) {
        if (this.afterBatch)
            this.afterBatch.add(update);
        else
            update();
    }

    startGame(gameOver: () => boolean, settle: () => boolean, waitingForChoice: () => boolean, advanceWhileIdle: () => boolean,
        damageChoices: DamagePreventionChoices, chooseTimestamp: ChooseTimestamp, orderZone: OrderZone) {
        this.revision++;
        for (const listeners of this.gameListenersByType.values())
            listeners.clear();
        this.gameListenersByType.clear();
        this.records.reset();
        this.manualGraveyardOrdering = false;
        this.effects.layers.reset();
        this.effects.endContinuousEffects();
        this.activeEvents.length = 0;
        this.currentBatch.length = 0;
        this.commitPending = false;
        this.eventsResolvedCallback.length = 0;
        this.resolutionSteps.length = 0;
        this.suspendedSteps.length = 0;
        this.idleCallbacks.length = 0;
        this.gameOver = gameOver;
        this.settleState = settle;
        this.waitingForChoice = waitingForChoice;
        this.advanceWhileIdle = advanceWhileIdle;
        this.choices = damageChoices;
        this.chooseTimestamp = chooseTimestamp;
        this.orderZone = orderZone;
    }

    onPerformed(eventType: GameEventType, listener: Listener) {
        if (!this.eventPerformedListenersByType.has(eventType))
            this.eventPerformedListenersByType.set(eventType, new Set<Listener>());

        this.eventPerformedListenersByType.get(eventType).add(listener);
    }

    offPerformed(eventType: GameEventType, listener: Listener) {
        this.eventPerformedListenersByType.get(eventType).delete(listener);
    }

    onGamePerformed<T extends GameEvent, State>(eventType: GameEventType, listener: (event: T, state: State) => void,
        options: GameSubscriptionOptions<T> & { captureBeforeBatch: (pending: readonly T[]) => State }): () => void;
    onGamePerformed<T extends GameEvent>(eventType: GameEventType, listener: (event: T) => void,
        options?: GameSubscriptionOptions<T>): () => void;
    onGamePerformed<T extends GameEvent, State>(eventType: GameEventType, listener: (event: T, state?: State) => void,
        { once, matches, captureBeforeBatch }: GameSubscriptionOptions<T> & { captureBeforeBatch?: (pending: readonly T[]) => State } = {}): () => void {
        const listeners = this.gameListenersByType.get(eventType) ?? new Set<GameSubscription>();
        this.gameListenersByType.set(eventType, listeners);

        let fired = false;
        const notify = (event: GameEvent, state?: State) => {
            if (fired || matches?.(event as T) === false)
                return;

            if (once) {
                fired = true;
                cancel();
            }
            if (captureBeforeBatch)
                listener(event as T, state);
            else
                listener(event as T);
        };
        const subscription: GameSubscription = captureBeforeBatch ? {
            capture: pending => {
                const state = captureBeforeBatch(pending as readonly T[]);
                return event => notify(event, state);
            },
        } : {
            notify: event => {
                if (listeners.has(subscription))
                    notify(event);
            },
        };
        const cancel = () => { listeners.delete(subscription); };
        listeners.add(subscription);
        return cancel;
    }

    onCheck(listener: CheckListener | CheckRegistration) {
        return this.effects.onCheck(listener, this.checkSource);
    }

    offCheck(listener: CheckListener) {
        this.effects.offCheck(listener);
    }

    withCheckSource<T>(source: CheckSource, register: () => T) {
        const previousSource = this.checkSource;
        this.checkSource = source;
        try {
            return register();
        } finally {
            this.checkSource = previousSource;
        }
    }

    onCheckRemovalOverride(override: CheckRemovalOverride) {
        this.effects.onCheckRemovalOverride(override);
    }

    offCheckRemovalOverride(override: CheckRemovalOverride) {
        this.effects.offCheckRemovalOverride(override);
    }

    startContinuousUntilEndOfTurn(ability: Ability, effect: ContinuousEffect) {
        // 514.2: End turn-limited effects during cleanup.
        const end = this.effects.startContinuous(ability, effect);
        this.onGamePerformed(GameEventType.Cleanup, end, { once: true });
    }

    activeEvents: GameEvent[] = [];
    // Selection handles issued before a committed event belong to the previous decision.
    revision = 0;
    performingEvents: boolean;

    addEvent(event: GameEvent) {
        this.addEvents([event]);
    }

    addEvents(events: GameEvent[]) {
        if (this.gameOver?.()) return;
        this.activeEvents.push(...events);
        this.checkForEffects(this.activeEvents);
        this.performAllEvents();
    }

    checkEvent(event: GameEvent): boolean {
        if (this.gameOver?.()) return false;
        const checked = this.effects.checkEvents([event], event);
        const preview = checked && this.effects.checkEvents([checked], checked, EventCheckPhase.PreviewCommit);
        return !!preview && (!isDamage(preview) || this.effects.damagePrevention.preview(preview, this.choices.turnOrder));
    }

    wouldPerformUnchanged(event: GameEvent): boolean {
        // CR 614.5: Inspect applicable replacements without choosing or consuming any of them.
        return !this.gameOver?.() && this.effects.checkEvents([event], event) === event
            && this.effects.checkEvents([event], event, EventCheckPhase.PreviewCommit) === event
            && !this.effects.hasOutcomeReplacingEffect(event);
    }

    private readonly paymentCompletions = new WeakMap<GameEvent, (success: boolean) => void>();

    performForPayment(event: GameEvent): ActionResult {
        return actionResult(finish => this.performImmediate(event, finish));
    }

    performImmediate(event: GameEvent, finish?: (success: boolean) => void): boolean {
        if (this.gameOver?.()) {
            finish?.(false);
            return false;
        }
        if (this.commitPending) {
            if (finish) this.onResolved(() => this.performImmediate(event, finish));
            else this.addEvent(event);
            return false;
        }

        const events = [event];
        const checkedEvent = this.checkForEffects(events, event);
        if (finish) {
            if (checkedEvent) this.paymentCompletions.set(checkedEvent, finish);
            else finish(false);
        }
        let performed = false;
        for (const [index, pending] of events.entries()) {
            const result = this.performEvent(pending);
            if (pending === checkedEvent)
                performed = result;
            if (this.commitPending) {
                this.currentBatch.unshift(...events.slice(index + 1));
                break;
            }
        }
        return performed;
    }

    performSimultaneous(events: GameEvent[], options?: { afterGameOver?: boolean }): boolean {
        const ended = this.gameOver?.();
        if (ended && !options?.afterGameOver) return false;
        if (this.commitPending && !ended) {
            const batch = [...events];
            this.onResolved(() => this.performSimultaneous(batch, options));
            return false;
        }

        // CR 104.1, 800.4a: Final departures still update zones without reopening play for choices.
        if (!ended) this.checkForEffects(events);
        const prepared = [...events];
        // Each replacement sees the whole simultaneous event (including any other uses of a shield).
        if (!ended) this.effects.checkEvents(prepared, undefined, EventCheckPhase.Commit);
        let performed = false;
        this.commitPrepared(prepared, (results, _, captured) => { performed = this.notifySimultaneous(results, captured); }, undefined, ended);
        return performed;
    }

    private notifySimultaneous(performed: GameEvent[], captured: CapturedListeners): boolean {
        // 704.3: Commit the whole batch before any listener observes its results.
        const notifications = performed.map(event => ({ event, listeners: this.getGameListeners(event) }));
        this.notifyCapturedListeners(performed, captured);
        for (const { event, listeners } of notifications)
            this.notifyPerformed(event, listeners);
        return performed.some(event => event.isAction);
    }

    onResolved(callback: () => void) {
        this.eventsResolvedCallback.push(callback);
        this.performAllEvents();
    }

    // Complete a mana activation synchronously during payment, or after its own choices and instructions.
    resolveInstructions(resolve: () => void, onDeferredFinish: () => void): boolean {
        const outer = this.resolutionSteps;
        this.resolutionSteps = [];
        const wasChoosing = this.waitingForChoice?.();
        try {
            resolve();
            if (!this.resolutionSteps.length && this.waitingForChoice?.() === wasChoosing) return true;
            outer.unshift(...this.resolutionSteps, onDeferredFinish);
            return false;
        } finally {
            this.resolutionSteps = outer;
        }
    }

    continueResolution(callback: () => void) {
        this.resolutionSteps.push(callback);
        this.performAllEvents();
    }

    onIdle(callback: () => void) {
        this.idleCallbacks.push(callback);
        this.performAllEvents();
    }

    checkForEffects(events: GameEvent[], checkedEvent?: GameEvent): GameEvent | undefined {
        return this.effects.checkEvents(events, checkedEvent, EventCheckPhase.ApplyProposal);
    }

    performAllEvents() {
        // Check if we're currently in the while loop
        if (this.performingEvents)
            return;

        this.performingEvents = true;

        try {
            while (!this.gameOver?.()) {
                if (this.commitPending) {
                    // 614.12a, 510.2: Only the choice exchange may run while a commit is suspended.
                    const index = this.activeEvents.findIndex(event => event.type === GameEventType.RequestResolutionChoice
                        || event.type === GameEventType.SubmitResolutionChoice);
                    if (index < 0)
                        break;
                    const [event] = this.activeEvents.splice(index, 1);
                    this.performEvent(event);
                } else if (this.currentBatch.length > 0) {
                    this.performEvent(this.currentBatch.shift());
                } else if (this.activeEvents.length > 0) {
                    this.currentBatch = this.activeEvents;
                    this.activeEvents = [];
                } else if (this.waitingForChoice?.()) {
                    // 117.2e: Process input events before resuming the current game action.
                    break;
                } else if (this.eventsResolvedCallback.length > 0) {
                    this.eventsResolvedCallback.shift()();
                } else if (this.resolutionSteps.length > 0) {
                    const next = this.resolutionSteps.shift();
                    // Finish this instruction's events, choices, and nested steps before its siblings.
                    if (this.resolutionSteps.length) {
                        this.suspendedSteps.push(this.resolutionSteps);
                        this.resolutionSteps = [];
                    }
                    next();
                } else if (this.suspendedSteps.length > 0) {
                    this.resolutionSteps = this.suspendedSteps.pop();
                } else if (this.settleState?.()) {
                    continue;
                } else if (this.idleCallbacks.length > 0) {
                    this.idleCallbacks.shift()();
                } else if (this.advanceWhileIdle?.()) {
                    continue;
                } else {
                    break;
                }
            }
        } finally {
            this.performingEvents = false;
        }
    }

    private performEvent(event: GameEvent): boolean {
        const { events, checked } = this.prepareEvent(event);
        let performed = false;
        this.commitPrepared(events, (results, checkedPerformed, captured) => {
            this.notifyCapturedListeners(results, captured);
            for (const pending of results)
                this.notifyPerformed(pending);
            performed = checkedPerformed;
            const finish = this.paymentCompletions.get(event);
            if (finish) {
                this.paymentCompletions.delete(event);
                finish(checkedPerformed);
            }
        }, checked);
        return performed;
    }

    private prepareEvent(event: GameEvent) {
        const events = [event];
        const checked = this.effects.checkEvents(events, event, EventCheckPhase.Commit);
        return { events, checked };
    }

    private commitPrepared(events: GameEvent[],
        notify: (performed: GameEvent[], checkedPerformed: boolean, captured: CapturedListeners) => void, checked?: GameEvent, replacementsResolved = false) {
        const omitted = new Set<GameEvent>();
        const commit = (damage?: readonly GameEvent_DealDamage[][], results: readonly GameEvent[] = [],
            afterDamage: readonly (() => void)[] = []) => {
            let damageIndex = 0;
            let checkedPortions: readonly GameEvent[] = [];
            const pending = damage ? [...events.flatMap(event => {
                if (!isDamage(event))
                    return [event];
                const portions = damage[damageIndex++];
                if (event === checked)
                    checkedPortions = portions;
                return portions;
            }), ...results] : events;
            const captured = this.captureGameListeners(pending);
            const enclosingRecords = this.simultaneousRecords;
            const batch = enclosingRecords ?? { records: [], captured: [] };
            batch.captured.push(...this.records.capture(pending));
            const performed: GameEvent[] = [];
            // CR 118.11: Replacing the action taken to pay a cost still pays that cost.
            let checkedPerformed = omitted.has(checked);
            const layers = this.effects.layers;
            const noteResult = (event: GameEvent, success: boolean) => {
                if (!success) return;
                performed.push(event);
                checkedPerformed ||= event === checked || checkedPortions.includes(event);
            };
            let index = 0;
            const performRemaining = () => {
                const previousBatch = this.afterBatch;
                const previousRecords = this.simultaneousRecords;
                const enclosingSimultaneous = layers.duringSimultaneousChanges;
                if (!enclosingSimultaneous) {
                    this.afterBatch = new Set();
                    if (pending.length > 1) layers.beginSimultaneousChanges();
                }
                // Nested immediate actions contribute outcomes to the enclosing simultaneous event (CR 700.1).
                if (pending.length > 1) this.simultaneousRecords = batch;
                let deferred: Exclude<ActionResult, boolean>;
                try {
                    if (!index) for (const event of pending) event.captureBeforeBatch?.();
                    while (index < pending.length) {
                        const event = pending[index++];
                        const result = event.perform(outcome => batch.records.push(outcome));
                        if (typeof result !== "boolean") {
                            deferred = result;
                            break;
                        }
                        noteResult(event, result);
                    }
                } finally {
                    this.simultaneousRecords = previousRecords;
                    if (!enclosingSimultaneous && pending.length > 1) layers.endSimultaneousChanges();
                    layers.changed();
                    const updates = this.afterBatch;
                    this.afterBatch = previousBatch;
                    if (!enclosingSimultaneous) updates?.forEach(update => update());
                }
                if (deferred) {
                    const event = pending[index - 1];
                    deferred(success => {
                        noteResult(event, success);
                        performRemaining();
                    });
                } else publish();
            };
            const publish = () => {
                // CR 603.6a: All simultaneous entrants and their continuous effects are now in place.
                const outcomes = enclosingRecords ? [] : batch.records.map(record => typeof record === "function" ? record() : record);
                const finish = () => {
                    if (!enclosingRecords) this.records.publish(outcomes, batch.captured);
                    // 615.5: Additional prevention effects follow the damage event, before priority or state checks.
                    for (const followUp of afterDamage)
                        followUp();
                    notify(performed, checkedPerformed, captured);
                };
                if (outcomes.length > 1)
                    this.orderZoneEntries(outcomes, finish);
                else finish();
            };
            performRemaining();
        };

        const resolveDamage = () => {
            const hits = events.filter(isDamage);
            if (!hits.length) {
                commit();
                return;
            }

            this.commitPending = true;
            this.effects.damagePrevention.resolve(hits, this.choices, (damage, additionalResults, afterDamage) => {
                this.prepareDamageResults(events, damage, additionalResults, results => {
                    this.commitPending = false;
                    commit(damage, results, afterDamage);
                });
            });
        };

        // CR 400.6, 707.5: Determine replacement choices before committing any simultaneous moves.
        const prepare = () => {
            const preparations = events.flatMap(event => {
                const preparation = event.preparation;
                return preparation ? [{ ...preparation,event }] : [];
            });
            if (!preparations.length) {
                this.orderTimestamps(events, resolveDamage);
                return;
            }
            if (preparations.length > 1) {
                // 101.4, 616.1: The active player makes simultaneous choices first.
                const players = this.choices.turnOrder();
                preparations.sort((a, b) => players.indexOf(a.player) - players.indexOf(b.player));
            }
            this.commitPending = true;
            const beforeEntry = new Set<GameEvent>();
            const next = (index: number) => {
                if (index < preparations.length) {
                    const preparation = preparations[index];
                    preparation.prepare((entryEvents, priorEvents = []) => {
                        // 122.6, 614.1c: Entry instructions such as counter placement commit in the zone-change batch.
                        const prepareActions = (actions: GameEvent[], finish: () => void) => {
                            if (!actions.length) return finish();
                            this.checkForEffects(actions);
                            this.effects.checkEvents(actions, undefined, EventCheckPhase.Commit);
                            this.replaceBatch(actions, () => {}, finish);
                        };
                        prepareActions(priorEvents, () => prepareActions(entryEvents, () => {
                            for (const action of priorEvents) beforeEntry.add(action);
                            events.splice(events.indexOf(preparation.event), 0, ...priorEvents);
                            events.push(...entryEvents);
                            next(index + 1);
                        }));
                    });
                    return;
                }
                this.commitPending = false;
                // CR 613.7m: Payments before entry and the entries themselves have different timestamps.
                this.orderTimestamps(events.filter(event => !beforeEntry.has(event)), resolveDamage);
            };
            next(0);
        };
        if (replacementsResolved) return prepare();
        this.replaceBatch(events, (original, result) => {
            if (original === checked) {
                if (result) checked = result;
                else omitted.add(original);
            }
        }, prepare);
    }

    private prepareDamageResults(events: readonly GameEvent[], damage: readonly GameEvent_DealDamage[][],
        additionalResults: GameEvent[], finish: (results: readonly GameEvent[]) => void) {
        const replaceResults = (results: GameEvent[], next: () => void) => {
            if (!results.length) return next();
            this.checkForEffects(results);
            this.effects.checkEvents(results, undefined, EventCheckPhase.Commit);
            this.replaceBatch(results, () => {}, next);
        };
        const prepareLifeLoss = () => {
            // CR 120.3a, 120.4c–d: Use post-prevention damage and any simultaneous life gains to replace the life-loss result.
            const lifeLoss = new Map<Player, number>();
            for (const hit of damage.flat()) {
                const recipient = hit.lifeLossRecipient;
                if (recipient) lifeLoss.set(recipient, (lifeLoss.get(recipient) ?? 0) + hit.amount);
            }
            if (!lifeLoss.size) return finish(additionalResults);

            const lifeGain = new Map<Player, number>();
            for (const event of [...events, ...additionalResults]) {
                if (isLifeGain(event) && event.canGainLife)
                    lifeGain.set(event.player, (lifeGain.get(event.player) ?? 0) + event.amount);
            }
            const lossResults = Array.from(lifeLoss, ([player, amount]) => new GameEvent_DamageLifeLoss(player, amount, lifeGain.get(player) ?? 0));
            replaceResults(lossResults, () => finish([...additionalResults, ...lossResults]));
        };

        replaceResults(additionalResults, prepareLifeLoss);
    }

    private checkSubstitute(event: GameEvent, added: GameEvent[]) {
        const events = [event];
        const proposed = this.checkForEffects(events, event);
        const checked = this.effects.checkEvents(events, proposed, EventCheckPhase.Commit);
        added.push(...events.filter(item => item !== checked));
        return checked;
    }

    // Combat assignment is a query. An effect can replace it with an ordinary action.
    resolveQuery<T extends GameEvent>(propose: () => T | undefined, queryType: abstract new (...args: never[]) => T,
        finish: (result?: T) => void) {
        const previous = this.commitPending;
        this.commitPending = true;
        const added: GameEvent[] = [];
        this.effects.resolveReplacements(propose, event => this.checkSubstitute(event, added), result => {
            this.commitPending = previous;
            const query = result instanceof queryType ? result : undefined;
            this.replaceBatch(added, () => {}, () => {
                if (result && !query) added.unshift(result);
                if (!added.length) return finish(query);
                this.commitPrepared(added, (performed, _, captured) => {
                    this.notifySimultaneous(performed, captured);
                    finish(query);
                }, undefined, true);
            });
        });
    }

    private replaceBatch(events: GameEvent[], replaced: (original: GameEvent, result?: GameEvent) => void, finish: () => void) {
        const previous = this.commitPending;
        const pending = [...events];
        const tapping = new Set<CardObject>();
        const eligible = (event: GameEvent) => {
            if (event.type !== GameEventType.TapCard) return true;
            const { permanent } = event as GameEvent_TapCard;
            return !permanent.retired && !permanent.tapped && !tapping.has(permanent);
        };
        const next = () => {
            // CR 101.4, 616.1f: A chosen effect can enable replacements for other
            // simultaneous events. Commit the results in the original batch order.
            const candidates = pending.filter(eligible).map(original => ({ original, player: this.effects.replacementPlayer(original) }));
            const order = this.choices.turnOrder();
            const first = candidates.filter(option => option.player)
                .sort((a, b) => order.indexOf(a.player) - order.indexOf(b.player))[0];
            if (!first) {
                this.commitPending = previous;
                return finish();
            }
            this.commitPending = true;
            const { original } = first;
            pending.splice(pending.indexOf(original), 1);
            const added: GameEvent[] = [];
            this.effects.resolveReplacements(() => eligible(original) ? original : undefined,
                event => this.checkSubstitute(event, added), result => {
                    if (result?.type === GameEventType.TapCard) tapping.add((result as GameEvent_TapCard).permanent);
                    if (original !== result || added.length) {
                        events.splice(events.indexOf(original), 1, ...(result ? [result] : []), ...added);
                        pending.push(...added);
                        replaced(original, result);
                    }
                    next();
                });
        };
        next();
    }

    private orderZoneEntries(records: readonly GameRecord[], finish: () => void) {
        // CR 401.4, 404.3: The owner orders simultaneous arrivals before observers see the pile.
        const entrants = records.flatMap(record => record.type === GameRecordType.ZoneChanged
            && ((record.newZone.kind === ZoneKind.Library && record.cause.putsOnTopOfLibrary)
                || (this.manualGraveyardOrdering && record.newZone.kind === ZoneKind.Graveyard))
            && record.newObject.zone === record.newZone ? [record.newObject] : []);
        if (entrants.length < 2) return finish();
        const groups = Map.groupBy(entrants, card => card.zone);
        const choices = this.choices.turnOrder().flatMap(player => [player.library, player.graveyard].flatMap(zone => {
            const cards = groups.get(zone);
            return cards?.length > 1 ? [{ player, zone: zone.kind, cards } as const] : [];
        }));
        if (!choices.length) return finish();
        this.commitPending = true;
        const next = () => {
            const choice = choices.shift();
            if (choice) return this.orderZone(choice.player, choice.zone, choice.cards, next);
            this.commitPending = false;
            finish();
        };
        next();
    }

    private orderTimestamps(events: GameEvent[], resume: () => void) {
        if (events.length < 2) return resume();
        // Several events can attempt to move the same object. Only one of those moves can succeed.
        const byCard = Map.groupBy(events.map(event => event.timestampAssignment).filter(value => value !== undefined),
            assignment => assignment.card);
        if (byCard.size < 2) return resume();
        const assignments = [...byCard.values()].map(([first]) => first);
        // CR 613.7m: Each player orders their objects, in active-player-first turn order.
        const groups = this.choices.turnOrder().map(player => assignments.filter(item => item.player === player));
        const entersGraveyard = (item: TimestampAssignment) =>
            byCard.get(item.card).every(assignment => assignment.destination === ZoneKind.Graveyard);
        const assign = (item: TimestampAssignment) => {
            const timestamp = this.effects.layers.nextTimestamp();
            for (const assignment of byCard.get(item.card)) assignment.assign(timestamp);
        };
        const next = () => {
            while (groups.length) {
                const group = groups[0];
                if (!this.gameOver?.() && group.length > 1 && (this.manualGraveyardOrdering || !group.every(entersGraveyard))) {
                    this.commitPending = true;
                    return this.chooseTimestamp(group[0].player, group.map(item => item.card), card => {
                        const index = group.findIndex(item => item.card === card);
                        assign(group.splice(index, 1)[0]);
                        next();
                    });
                }
                group.forEach(assign);
                groups.shift();
            }
            this.commitPending = false;
            resume();
        };
        next();
    }

    private getGameListeners(event: GameEvent): Listener[] {
        // 603.7a: A registration made during dispatch starts with a later event.
        return [event.type, GameEventType.All].flatMap(type => [...(this.gameListenersByType.get(type) ?? [])]
            .flatMap(subscription => "notify" in subscription ? [subscription.notify] : []));
    }

    private captureGameListeners(pending: readonly GameEvent[]): CapturedListeners {
        // 603.10: Capture look-back subscriptions before any event in the batch changes the game state.
        const captured = new Map<GameEventType, Listener[]>();
        for (const [type, subscriptions] of this.gameListenersByType) {
            const lookbacks = [...subscriptions].filter(subscription => "capture" in subscription);
            if (!lookbacks.length)
                continue;
            const candidates = pending.filter(event => type === GameEventType.All || type === event.type);
            if (candidates.length)
                captured.set(type, lookbacks.map(subscription => subscription.capture(candidates)));
        }
        return captured;
    }

    private notifyCapturedListeners(performed: readonly GameEvent[], captured: CapturedListeners) {
        if (!captured.size)
            return;

        for (const event of performed) {
            for (const type of [event.type, GameEventType.All]) {
                for (const listener of captured.get(type) ?? [])
                    listener(event);
            }
        }
    }

    private notifyPerformed(event: GameEvent, gameListeners = this.getGameListeners(event)) {
        this.revision++;
        for (const listener of gameListeners)
            listener(event);

        this.eventPerformedListenersByType.get(event.type)?.forEach(listener => listener(event));
        this.eventPerformedListenersByType.get(GameEventType.All)?.forEach(listener => listener(event));

        // Action labels can identify cards drawn or moved between hidden zones.
        if (event.type === GameEventType.Log)
            console.log(`%cGameEvent: ${event.label}`, "color: cyan;");
        event.callback?.();
    }
}

const gameEventManager = new GameEventManager();
export default gameEventManager;
