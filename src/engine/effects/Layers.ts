import type { WordReplacement } from "~/rulesWords";
import type { Ability } from "@engine/abilities/Ability";
import type { CardObject } from "@engine/GameObject";
import type { ManaCost } from "@engine/mana";
import type Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import { type CardColour,type CardDef,CardType } from "~/defs";

// CR 613.1–4. Numeric order is the order of application.
export enum Layer {
    Copy, FaceDown, Control, Text, Type, Colour, Ability, DefinePT, SetPT, ModifyPT, SwitchPT,
}

export interface Characteristics {
    wordReplacements: readonly WordReplacement[];
    definition: Readonly<CardDef>;
    name: string;
    cost?: ManaCost;
    types: readonly CardType[];
    subtypes: readonly string[];
    colours: ReadonlySet<CardColour>;
    baseColours: ReadonlySet<CardColour>;
    abilities: readonly Ability[];
    prohibitedAbilities?: readonly ((ability: Ability) => boolean)[];
    controller?: Player;
    basePower: number;
    baseToughness: number;
    power: number;
    toughness: number;
}

// CR 708.2: These values, including the absence of a mana cost, are copiable.
export const faceDownCreature: CardDef = {
    name: "", types: [CardType.Creature], cost: undefined, abilities: [], power: 2, toughness: 2,
    image_url: "", artist: "",
};

interface Instruction {
    operands: readonly unknown[];
    operation(state: Characteristics, ...operands: readonly unknown[]): void;
}

export interface LayerChange {
    layer: Layer;
    prepare(object: CardObject): Instruction | undefined;
    canStartOn?(object: CardObject): boolean;
}

// CR 613.8a: Reuse the operation across preparations and capture all variable inputs as operands.
// A fixed +1/+1 modifier still gives the same instruction after the starting power changes.
export function change<T extends readonly unknown[]>(layer: Layer, operands: (object: CardObject) => T,
    operation: (state: Characteristics, ...values: T) => void): LayerChange {
    return { layer, prepare: object => ({ operation, operands: operands(object) }) };
}

export interface LayerEffect {
    select(): readonly CardObject[];
    changes: readonly LayerChange[];
    characteristicDefining?: boolean;
    // Parts of one static ability operating on the same slate selection share recipients (613.6).
    selectionKey?: string;
}

export interface TimedEffect extends LayerEffect {
    timestamp(): number;
}
type States = Map<CardObject, Characteristics>;
export type LayerCondition = (states: ReadonlyMap<CardObject, Readonly<Characteristics>>) => boolean;
type LayerDuration = { holds: LayerCondition; end: () => void };
type Plan = Map<CardObject, Instruction[]>;

function sameOperand(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b))
        return a.length === b.length && a.every((item, index) => sameOperand(item, b[index]));
    if (a instanceof Set && b instanceof Set)
        return a.size === b.size && [...a].every(item => b.has(item));
    return false;
}

function samePlan(first: Plan | undefined, second: Plan | undefined) {
    if (!first || !second || first.size !== second.size)
        return first === second;
    for (const [object, instructions] of first) {
        const other = second.get(object);
        if (!other || instructions.length !== other.length || instructions.some((instruction, i) =>
            instruction.operation !== other[i].operation || !sameOperand(instruction.operands, other[i].operands)))
            return false;
    }
    return true;
}

// Ignore only edges inside dependency loops, preserving dependencies into and out of them (613.8b).
function reaches(from: TimedEffect, to: TimedEffect, prerequisites: (effect: TimedEffect) => TimedEffect[], seen = new Set<TimedEffect>()): boolean {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return prerequisites(from).some(next => reaches(next, to, prerequisites, seen));
}

export class LayerSystem {
    private clock = 0;
    private readonly objects = new Set<CardObject>();
    private readonly registered = new Set<TimedEffect>();
    private readonly durations = new Map<object, LayerDuration>();
    private context?: States;
    private simultaneous?: States;
    private readScope?: { states?: States };
    private published?: { revision: number; states: States };
    private readonly resolvingSpells = new WeakMap<CardObject, CardObject>();
    private reconciling = false;
    private dirty = false;

    constructor(private readonly afterBatch: (callback: () => void) => void) {}

    nextTimestamp() { return ++this.clock; }

    track(object: CardObject) { this.objects.add(object); this.changed(); }
    forget(object: CardObject) { this.objects.delete(object); this.changed(); }
    reset() {
        this.objects.clear();
        this.registered.clear();
        this.durations.clear();
        this.invalidateSnapshots();
    }

    // 611.2c: Capture the resolving effect's objects, including their zone identity.
    registerResolved(effect: LayerEffect, timestamp = this.nextTimestamp(), duration?: LayerDuration) {
        // 611.2b: A conditional duration must hold when the effect starts.
        if (duration && !duration.holds(this.evaluate())) {
            duration.end();
            return () => {};
        }
        const objects = new Set(effect.select());
        const origin = (object: CardObject) => objects.has(object) ? object : this.resolvingSpells.get(object);
        const changes = effect.changes.map(part => {
            if (!part.canStartOn) return part;
            // 113.11: A resolved grant that cannot start on this recipient stays inapplicable.
            const eligible = new Set([...objects].filter(object => part.canStartOn(object)));
            return { ...part, prepare: (object: CardObject) => eligible.has(origin(object)) ? part.prepare(object) : undefined };
        });
        return this.register({
            ...effect,
            changes,
            select: () => [...this.context.keys()].filter(object => objects.has(origin(object))),
        }, timestamp, duration);
    }

    continuesFromSpell(entering: CardObject, spell: CardObject) {
        this.resolvingSpells.set(entering, spell);
    }

    get duringSimultaneousChanges() { return !!this.simultaneous; }

    // 608.2f: Each operation in a simultaneous event sees the characteristics that
    // existed before any member changed the battlefield.
    beginSimultaneousChanges() { this.simultaneous = this.evaluate(); }
    endSimultaneousChanges() { this.simultaneous = undefined; }

    register(effect: LayerEffect, timestamp = this.nextTimestamp(), duration?: LayerDuration) {
        const timed = { ...effect, timestamp: () => timestamp };
        this.registered.add(timed);
        if (duration) this.durations.set(timed, { holds: duration.holds, end: () => {
            this.unregister(timed);
            duration.end();
        } });
        this.changed();
        return () => this.unregister(timed);
    }

    // CR 611.2b: A duration can lapse after the ability is activated and before the effect starts.
    watchDuration(holds: LayerCondition, end: () => void) {
        const duration = { holds, end };
        if (holds(this.evaluate())) this.durations.set(duration, duration);
        else end();
        return () => { this.durations.delete(duration); };
    }

    private unregister(effect: TimedEffect) {
        this.durations.delete(effect);
        if (this.registered.delete(effect)) this.changed();
    }

    invalidateSnapshots() {
        this.published = undefined;
        if (this.readScope) this.readScope.states = undefined;
    }

    changed() {
        this.invalidateSnapshots();
        this.dirty = true;
        this.afterBatch(this.reconcile);
    }

    // The renderer reads after the engine settles. Declaration edits also change the game revision.
    settledSnapshot(revision: number): ReadonlyMap<CardObject, Readonly<Characteristics>> {
        if (this.published?.revision !== revision)
            this.published = { revision, states: this.evaluate() };
        return this.published.states;
    }

    // Share one evaluation within a synchronous observation or legality query. Commands run outside this scope.
    withSnapshot<T>(query: () => T): T {
        if (this.readScope) return query();
        this.readScope = {};
        try { return query(); }
        finally { this.readScope = undefined; }
    }

    // Reads, including speculative dependency checks, never set up listeners or move objects.
    read(object: CardObject): Characteristics {
        if (this.context) return this.state(object);
        if (this.simultaneous) return this.simultaneous.get(object) ?? this.evaluate(object).get(object);
        if (this.readScope && this.objects.has(object)) {
            this.readScope.states ??= this.evaluate();
            return this.readScope.states.get(object);
        }
        return this.evaluate(object).get(object);
    }

    // 613.2c: Copy effects read only through the end of layer 1.
    copiable(object: CardObject) { return this.evaluate(object, Layer.FaceDown).get(object); }

    private state(object: CardObject) {
        if (!this.context.has(object))
            this.context.set(object, object.startingCharacteristics());
        return this.context.get(object);
    }

    private readonly reconcile = () => {
        if (this.reconciling) return;
        this.reconciling = true;
        const notifications = new Set<() => void>();
        try {
            while (this.dirty) {
                this.dirty = false;
                const states = this.evaluate();
                // 611.2a: End expired effects permanently using committed characteristics, never layer probes.
                for (const [key, duration] of this.durations) {
                    if (duration.holds(states)) continue;
                    this.durations.delete(key);
                    duration.end();
                }
                if (this.dirty) continue;
                for (const [object, state] of states) {
                    if (!this.objects.has(object)) continue;
                    const notify = object.reconcileCharacteristics(state, states);
                    if (notify) notifications.add(notify);
                }
            }
        } finally { this.reconciling = false; }
        for (const notify of notifications) notify();
    };

    private evaluate(extra?: CardObject, through = Layer.SwitchPT) {
        const previous = this.context;
        const states: States = new Map();
        this.context = states;
        try {
            for (const object of this.objects) this.state(object);
            if (extra) this.state(extra);
            const started = new Map<TimedEffect, readonly CardObject[]>();
            let effects = this.effects(started);
            for (let layer = Layer.Copy; layer <= through; layer++) {
                effects = this.applyLayer(layer, effects, started);
                if (layer === Layer.SetPT) {
                    for (const state of states.values()) {
                        state.basePower = state.power;
                        state.baseToughness = state.toughness;
                    }
                }
                if (layer === Layer.FaceDown) {
                    for (const [object, state] of states) {
                        // 613.2c: Colours after layer one are copiable.
                        state.baseColours = state.colours;
                        // 305.6: Intrinsic land abilities aren't part of the copiable rules text.
                        if (through > layer)
                            state.abilities = object.withLandAbilities(state);
                    }
                }
            }
            return states;
        } finally { this.context = previous; }
    }

    private effects(started: Map<TimedEffect, readonly CardObject[]>) {
        const effects = new Set([...this.registered, ...started.keys()]);
        for (const [object, state] of this.context) {
            for (const effect of object.objectEffects) effects.add(effect);
            for (const ability of state.abilities) {
                for (const effect of ability.layerEffects) {
                    if (object.zone instanceof Battlefield || effect.characteristicDefining)
                        effects.add(effect);
                }
            }
        }
        return effects;
    }

    private plan(effect: TimedEffect, layer: Layer, started: Map<TimedEffect, readonly CardObject[]>) {
        const result: Plan = new Map();
        const changes = effect.changes.filter(change => change.layer === layer);
        for (const object of started.get(effect) ?? effect.select())
            result.set(object, changes.map(change => change.prepare(object)).filter(instruction => instruction !== undefined));
        return result;
    }

    private apply(plan: Plan, layer: Layer) {
        let abilitiesChanged = false;
        for (const [object, instructions] of plan) {
            const before = this.state(object);
            const state = { ...before };
            for (const instruction of instructions) {
                const previousController = state.controller;
                instruction.operation(state, ...instruction.operands);
                // CR 800.4a–b: Control effects granting control to a departed seat end.
                if (layer === Layer.Control && state.controller?.lossReason !== undefined)
                    state.controller = previousController;
                if (state.prohibitedAbilities?.length)
                    state.abilities = state.abilities.filter(ability => !state.prohibitedAbilities.some(matches => matches(ability)));
            }
            if (layer === Layer.Type || (layer === Layer.Text && state.subtypes !== before.subtypes))
                state.abilities = object.withLandAbilities(state);
            this.context.set(object, state);
            abilitiesChanged ||= state.abilities !== before.abilities;
        }
        return abilitiesChanged;
    }

    private applyLayer(layer: Layer, effects: Set<TimedEffect>, started: Map<TimedEffect, readonly CardObject[]>) {
        const done = new Set<TimedEffect>();
        for (;;) {
            const candidates = [...effects].filter(effect => !done.has(effect) && effect.changes.some(part => part.layer === layer));
            if (!candidates.length) return effects;
            // 613.3: In layers 2–6, finish characteristic-defining abilities first.
            const defining = layer >= Layer.Control && layer <= Layer.Ability
                ? candidates.filter(effect => effect.characteristicDefining) : [];
            const group = (defining.length ? defining : candidates).sort((a, b) => a.timestamp() - b.timestamp());
            const plans = new Map(group.map(effect => [effect, this.plan(effect, layer, started)]));
            const next = group.length === 1 ? group[0] : this.independent(group, plans, layer, started);
            const plan = plans.get(next);
            const abilitiesChanged = this.apply(plan, layer);
            // An effect with later components continues even if its generating ability disappears.
            if (!started.has(next) && next.changes.some(change => change.layer > layer))
                started.set(next, [...plan.keys()]);
            if (abilitiesChanged) effects = this.effects(started);
            done.add(next);
        }
    }

    private independent(group: TimedEffect[], plans: Map<TimedEffect, Plan>, layer: Layer,
        started: Map<TimedEffect, readonly CardObject[]>) {
        const before = this.context;
        const simulations = new Map<TimedEffect, { states: States; available?: Set<TimedEffect> }>();
        const edges = new Map<TimedEffect, TimedEffect[]>();
        const prerequisites = (effect: TimedEffect) => {
            const known = edges.get(effect);
            if (known) return known;
            const dependencies: TimedEffect[] = [];
            for (const candidate of group) {
                if (candidate === effect || !!effect.characteristicDefining !== !!candidate.characteristicDefining) continue;
                let simulated = simulations.get(candidate);
                if (!simulated) {
                    this.context = new Map(before);
                    const available = this.apply(plans.get(candidate), layer) ? this.effects(started) : undefined;
                    simulated = { states: this.context, available };
                    simulations.set(candidate, simulated);
                }
                this.context = simulated.states;
                const after = (!simulated.available || simulated.available.has(effect)) ? this.plan(effect, layer, started) : undefined;
                if (!samePlan(plans.get(effect), after)) dependencies.push(candidate);
            }
            edges.set(effect, dependencies);
            return dependencies;
        };
        try {
            // CR 613.8b: Once the earliest effect can apply, later effects' dependencies need no further probes.
            return group.find(effect => prerequisites(effect).every(other => reaches(other, effect, prerequisites)));
        } finally { this.context = before; }
    }
}
