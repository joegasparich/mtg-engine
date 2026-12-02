import type Player from "@engine/Player";
import type { Ability } from "@engine/abilities/Ability";
import { type DamageEffect,DamagePreventionSystem } from "@engine/effects/DamagePrevention";
import type gameEventManager from "@engine/events/GameEventManager";
import type { GameEvent } from "@engine/events/GameEventManager";
import type { CardObject,Permanent } from "@engine/GameObject";
import { LayerSystem,type LayerCondition,type LayerEffect } from "./Layers";
import { abilityGrant } from "./AbilityGrant";
import { removeIf } from "@utility/arrayUtility";
import type { AbilityDef,Keyword } from "~/defs";

type EventDispatcher = Pick<typeof gameEventManager, "addEvent" | "performImmediate" | "performSimultaneous" | "continueResolution" | "afterSimultaneousChanges">;

export interface EventCheck {
    readonly events: readonly GameEvent[];
    readonly committing: boolean;
    add(event: GameEvent): void;
    // Rewrite the proposal synchronously, e.g. to collect overlapping untap restrictions.
    replace(event: GameEvent, replacement: GameEvent): void;
    removeWhere(predicate: (event: GameEvent) => boolean): boolean;
}

export interface ReplacementOptions {
    player: Player;
    label: string;
    onApply?: () => void;
    confirm?: (resume: (accepted: boolean) => void) => void;
    repeatAfterApply?: boolean;
}

export interface ReplacementCheck {
    readonly event: GameEvent;
    // Pass the same event to continue after onApply, or undefined to omit it.
    replace(replacement: GameEvent | undefined, options: ReplacementOptions): void;
}

type ReplacementListener = (check: ReplacementCheck) => void;
export type ChooseReplacement = (player: Player, options: readonly string[], resume: (index: number) => void) => void;
type ReplacementOffer = ReplacementOptions & { result?: GameEvent; source?: CheckSource };
export type CheckListener = (check: EventCheck) => void;
export type CheckSource = { readonly object: CardObject; readonly keyword?: Keyword; readonly ability?: Ability };
export type CheckRemovalOverride = (event: GameEvent, source: CheckSource, replacement?: GameEvent) => boolean;

export enum EventCheckPhase {
    Proposal,
    ApplyProposal,
    PreviewCommit,
    Commit,
}

type EventCheckOptions = {
    readonly beforeCommit?: boolean;
    readonly references?: () => readonly CardObject[];
};

export type CheckRegistration =
    | ({ check: CheckListener; playerOrdered?: never } & EventCheckOptions)
    | { playerOrdered: ReplacementListener; check?: never; beforeCommit?: never; references?: () => readonly CardObject[] };

export enum ContinuousEffectKind {
    EventCheck,
    CheckOverride,
    AbilityGrant,
    DamageEffect,
    Layered,
}

export type Recipients = readonly Permanent[] | (() => readonly Permanent[]);

export function getRecipients(recipients: Recipients): readonly Permanent[] {
    return typeof recipients === "function" ? recipients() : recipients;
}

type AbilityGrantEffect = {
    kind: ContinuousEffectKind.AbilityGrant;
    grant: AbilityDef;
    recipients: Recipients;
};
export type ContinuousEffect =
    | ({ kind: ContinuousEffectKind.EventCheck } & CheckRegistration)
    | { kind: ContinuousEffectKind.CheckOverride; allow: CheckRemovalOverride }
    | { kind: ContinuousEffectKind.Layered; effect: LayerEffect; timestamp?: number; forAsLongAs?: LayerCondition }
    | AbilityGrantEffect
    | { kind: ContinuousEffectKind.DamageEffect; rule: DamageEffect };

// 609.1 and 610.1: A resolving instruction produces events and can continue after a player choice.
export class OneShotEffect {
    constructor(readonly ability: Ability, private readonly events: EventDispatcher) {}

    emit(event: GameEvent) {
        event.effect = this;
        this.events.addEvent(event);
    }

    performImmediate(event: GameEvent) {
        event.effect = this;
        this.events.performImmediate(event);
    }

    performSimultaneous(events: GameEvent[]) {
        for (const event of events)
            event.effect = this;
        this.events.performSimultaneous(events);
    }

    continueResolution(callback: () => void) {
        this.events.continueResolution(callback);
    }
}

export class EffectSystem {
    readonly damagePrevention = new DamagePreventionSystem((hit, source, replacement) => this.canRemove(hit, source, replacement), source => this.applied(source));
    private readonly eventChecks = new Map<CheckListener | ReplacementListener, CheckRegistration & { source?: CheckSource }>();
    private readonly checkOverrides = new Set<CheckRemovalOverride>();
    private readonly activeContinuousEffects = new Set<() => void>();
    readonly layers: LayerSystem;

    constructor(private readonly events: EventDispatcher, private readonly choose: ChooseReplacement,
        canChangeControl: (permanent: CardObject, previous: Player, next: Player) => boolean) {
        this.layers = new LayerSystem(callback => this.events.afterSimultaneousChanges(callback), canChangeControl);
    }

    private resolvingSource?: CardObject;
    private readonly appliedListeners = new Set<(source: CardObject) => void>();

    onApplied(listener: (source: CardObject) => void) {
        this.appliedListeners.add(listener);
        return () => this.appliedListeners.delete(listener);
    }

    private applied(source: CardObject) {
        for (const listener of this.appliedListeners) listener(source);
    }

    // Several instructions of one spell or ability can produce separate one-shot effects.
    resolveFrom<T>(source: CardObject, resolve: () => T): T {
        const previous = this.resolvingSource;
        if (source === previous) return resolve();
        this.resolvingSource = source;
        try {
            this.applied(source);
            return resolve();
        } finally {
            this.resolvingSource = previous;
        }
    }

    resolveOneShot(ability: Ability, apply: (effect: OneShotEffect) => void) {
        this.resolveFrom(ability.source, () => apply(new OneShotEffect(ability, this.events)));
    }

    startContinuous(ability: Ability, effect: ContinuousEffect): () => void {
        // Registration may end a conditional effect immediately, before it returns its cleanup.
        let stop = () => {};
        const end = () => {
            if (this.activeContinuousEffects.delete(end))
                stop();
        };
        this.activeContinuousEffects.add(end);
        stop = this.applyContinuous(ability, effect, end);
        return end;
    }

    endContinuousEffects() {
        for (const end of this.activeContinuousEffects)
            end();
    }

    getEventCheckReferences(): CardObject[] {
        return [
            ...[...this.eventChecks.values()].flatMap(check => check.references?.() ?? []),
            ...this.damagePrevention.getSourceReferences(),
        ];
    }

    private applyContinuous(ability: Ability, effect: ContinuousEffect, end: () => void): () => void {
        switch (effect.kind) {
            case ContinuousEffectKind.EventCheck:
                return this.onCheck(effect, { object: ability.source, keyword: ability.def.keyword, ability });
            case ContinuousEffectKind.CheckOverride:
                this.onCheckRemovalOverride(effect.allow);
                return () => this.offCheckRemovalOverride(effect.allow);
            case ContinuousEffectKind.DamageEffect:
                return this.damagePrevention.register(effect.rule,
                    { object: ability.source, keyword: ability.def.keyword, ability });
            case ContinuousEffectKind.Layered:
                return this.layers.registerResolved(effect.effect, effect.timestamp,
                    effect.forAsLongAs && { holds: effect.forAsLongAs, end });
            case ContinuousEffectKind.AbilityGrant: {
                const recipients = typeof effect.recipients === "function" ? effect.recipients : [...effect.recipients];
                const timestamp = this.layers.nextTimestamp();
                const words = ability.wordReplacements;
                const contribution = { select: () => getRecipients(recipients),
                    changes: [abilityGrant(effect.grant, ability.source, () => timestamp, () => words).change] };
                return typeof recipients === "function" ? this.layers.register(contribution, timestamp)
                    : this.layers.registerResolved(contribution, timestamp);
            }
        }
    }

    onCheck(check: CheckListener | CheckRegistration, source?: CheckSource) {
        const registration = typeof check === "function" ? { check } : check;
        const listener = registration.playerOrdered ?? registration.check;
        if (!this.eventChecks.has(listener)) this.eventChecks.set(listener, { ...registration, source });
        return () => this.eventChecks.delete(listener);
    }

    offCheck(check: CheckListener | ReplacementListener) {
        this.eventChecks.delete(check);
    }

    onCheckRemovalOverride(allow: CheckRemovalOverride) {
        this.checkOverrides.add(allow);
    }

    offCheckRemovalOverride(allow: CheckRemovalOverride) {
        this.checkOverrides.delete(allow);
    }

    checkEvents(events: GameEvent[], checkedEvent?: GameEvent, phase = EventCheckPhase.Proposal): GameEvent | undefined {
        const beforeCommit = phase === EventCheckPhase.PreviewCommit || phase === EventCheckPhase.Commit;
        for (const registration of this.eventChecks.values()) {
            if (!registration.check || !!registration.beforeCommit !== beforeCommit)
                continue;

            const { source, check } = registration;
            let changed = false;
            check({
                events,
                committing: phase === EventCheckPhase.Commit,
                add: event => { events.push(event); changed = true; },
                replace: (event, replacement) => {
                    const index = events.indexOf(event);
                    if (index < 0 || !this.canRemove(event, source, replacement))
                        return;

                    replacement.effect ??= event.effect;
                    events[index] = replacement;
                    changed ||= event !== replacement;
                    if (checkedEvent === event)
                        checkedEvent = replacement;
                },
                removeWhere: predicate => {
                    const count = events.length;
                    removeIf(events, event => predicate(event) && this.canRemove(event, source));
                    changed ||= events.length < count;
                    return events.length < count;
                },
            });
            if (changed && source && (phase === EventCheckPhase.ApplyProposal || phase === EventCheckPhase.Commit))
                this.applied(source.object);
        }
        return events.includes(checkedEvent) ? checkedEvent : undefined;
    }

    private replacementOptions(event: GameEvent, used?: ReadonlySet<ReplacementListener>) {
        const options = new Map<ReplacementListener, ReplacementOffer>();
        for (const registration of this.eventChecks.values()) {
            const { playerOrdered, source } = registration;
            if (!playerOrdered || used?.has(playerOrdered)) continue;
            playerOrdered({ event, replace: (result, option) => {
                if (this.canRemove(event, source, result)) options.set(playerOrdered, { ...option, result, source });
            } });
        }
        return options;
    }

    replacementPlayer(event: GameEvent): Player | undefined {
        return this.replacementOptions(event).values().next().value?.player;
    }

    hasOutcomeReplacingEffect(event: GameEvent): boolean {
        return [...this.replacementOptions(event).values()].some(replacement => replacement.result !== event);
    }

    // CR 614.5, 616.1f: Each effect gets one opportunity for this event. Discover
    // applicable effects again after the player applies or declines one.
    resolveReplacements(propose: () => GameEvent | undefined, checkSubstitute: (event: GameEvent) => GameEvent | undefined,
        finish: (event?: GameEvent) => void) {
        const used = new Set<ReplacementListener>();
        const next = () => {
            const event = propose();
            if (!event) return finish();
            const options = this.replacementOptions(event, used);
            if (!options.size) return finish(event);
            const apply = (listener: ReplacementListener, current: GameEvent, option: ReplacementOffer) => {
                const resolve = (accepted: boolean) => {
                    if (!accepted || !option.repeatAfterApply) used.add(listener);
                    if (accepted) {
                        if (option.source) this.applied(option.source.object);
                        option.onApply?.();
                        const result = option.result;
                        if (!result) return finish();
                        if (result !== current) {
                            result.effect ??= current.effect;
                            const checked = checkSubstitute(result);
                            propose = () => checked;
                        }
                    }
                    next();
                };
                if (option.confirm) option.confirm(resolve);
                else resolve(true);
            };
            const [[first, option]] = options;
            if (options.size === 1) return apply(first, event, option);
            const listeners = [...options.keys()];
            this.choose(option.player, [...options.values()].map(value => value.label), index => {
                const current = propose();
                const listener = listeners[index];
                const live = current && this.replacementOptions(current, used).get(listener);
                if (live && live.player === option.player) apply(listener, current, live);
                else next();
            });
        };
        next();
    }

    private canRemove(event: GameEvent, source?: CheckSource, replacement?: GameEvent): boolean {
        if (source) {
            for (const allow of this.checkOverrides) {
                if (allow(event, source, replacement))
                    return false;
            }
        }
        return true;
    }
}
