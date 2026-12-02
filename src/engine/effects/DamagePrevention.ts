import type { CheckSource,ChooseReplacement } from "@engine/effects/EffectSystem";
import type { DamageRecipient,GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import type { GameEvent } from "@engine/events/GameEventManager";
import type { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";

export enum DamagePreventionKind {
    Points,
    NextHit,
    EveryHit,
    PerPoint,
}

export enum DamageRedirectionKind {
    Points = "RedirectPoints",
    NextHit = "RedirectNextHit",
    EveryHit = "RedirectEveryHit",
}

type DamageMatch = (hit: Pick<GameEvent_DealDamage, "source" | "recipient" | "damageKind" | "effect" | "effect">) => boolean;

export type DamageRedirection =
    | { kind: DamageRedirectionKind.NextHit; recipient: DamageRecipient; destination: DamageRecipient; source: CardObject }
    | { kind: DamageRedirectionKind.Points; recipient: DamageRecipient; destination: DamageRecipient; amount: number }
    | { kind: DamageRedirectionKind.EveryHit; readonly destination: DamageRecipient | undefined; matches: DamageMatch };

export enum DamageAllocationAction {
    Prevent = "prevent",
    Redirect = "redirect",
}

export type DamagePrevention =
    | { kind: DamagePreventionKind.Points; target: DamageRecipient | GameEvent_DealDamage; amount: number }
    | { kind: DamagePreventionKind.PerPoint; recipient: DamageRecipient; capacity(): number; onApplied(amount: number): void; label: string }
    | {
        kind: DamagePreventionKind.NextHit;
        recipient: DamageRecipient;
        source: CardObject;
        allBut?: number;
        matches?: DamageMatch;
        onPrevented?: (amount: number) => readonly GameEvent[];
        // Share a key only when the matching conditions are identical for the same ability definition.
        equivalenceKey?: PropertyKey;
    }
    | { kind: DamagePreventionKind.EveryHit; matches: DamageMatch };

export enum DamageReplacementKind {
    BeforeDamage = "BeforeDamage",
    AdditionalHit = "AdditionalHit",
    ChangeAmount = "ChangeAmount",
}

export type DamageEffect = DamagePrevention | DamageRedirection | {
    kind: DamageReplacementKind.BeforeDamage;
    matches: DamageMatch;
    apply(): void;
    label: string;
} | {
    kind: DamageReplacementKind.AdditionalHit;
    source: CardObject;
    recipient: DamageRecipient;
    references?: readonly CardObject[];
    createHit(hit: GameEvent_DealDamage): GameEvent_DealDamage;
} | {
    kind: DamageReplacementKind.ChangeAmount;
    replaceAmount(hit: GameEvent_DealDamage): number | undefined;
};

export type DamagePreventionChoices = {
    turnOrder(): readonly Player[];
    chooseEffect: ChooseReplacement;
    allocate(player: Player, hits: readonly GameEvent_DealDamage[], total: number, action: DamageAllocationAction,
        resume: (amounts: readonly number[]) => void): void;
};

type Registration = { effect: DamageEffect; by: CheckSource; remaining: number };
type Hit = { event: GameEvent_DealDamage; originalEvent: GameEvent_DealDamage; originalIndex: number; amount: number; appliedOnce: Set<Registration> };
type Application = { rule: Registration; hits: Hit[]; capacity: number; additionalHit?: GameEvent_DealDamage };

function isPoints(effect: DamageEffect) {
    return effect.kind === DamagePreventionKind.Points || effect.kind === DamagePreventionKind.PerPoint
        || effect.kind === DamageRedirectionKind.Points;
}

export class DamagePreventionSystem {
    private readonly rules = new Set<Registration>();

    constructor(private readonly canModify: (hit: GameEvent_DealDamage, source: CheckSource, replacement?: GameEvent_DealDamage) => boolean,
        private readonly applied: (source: CardObject) => void) {}

    register(effect: DamageEffect, by: CheckSource): () => void {
        const remaining = "amount" in effect ? effect.amount : 1;
        const rule = { effect, by, remaining };
        if (remaining > 0)
            this.rules.add(rule);
        return () => { this.rules.delete(rule); };
    }

    getSourceReferences(): CardObject[] {
        const references: CardObject[] = [];
        for (const { effect } of this.rules) {
            if ("references" in effect && effect.references) references.push(...effect.references);
            if ("source" in effect) {
                references.push(effect.source);
                if (effect.source.resolvedDamageSource)
                    references.push(effect.source.resolvedDamageSource);
            }
            let target = effect.kind === DamagePreventionKind.Points ? effect.target
                : "recipient" in effect ? effect.recipient : undefined;
            if (target && "recipient" in target) {
                references.push(target.source);
                target = target.recipient;
            }
            if (target && "card" in target)
                references.push(target);
            const destination = "destination" in effect && effect.destination;
            if (destination && "card" in destination)
                references.push(destination);
        }
        return references;
    }

    preview(hit: GameEvent_DealDamage, turnOrder: DamagePreventionChoices["turnOrder"]): boolean {
        let willDealDamage = false;
        this.resolve([hit], {
            turnOrder,
            chooseEffect: (_player, _options, resume) => resume(0),
            allocate: (_player, hits, total, _action, resume) => resume(hits.map(hit => {
                const amount = Math.min(hit.amount, total);
                total -= amount;
                return amount;
            })),
        }, ([resolved]) => { willDealDamage = resolved.length > 0; }, false);
        return willDealDamage;
    }

    resolve(events: readonly GameEvent_DealDamage[], choices: DamagePreventionChoices,
        commit: (resolved: readonly GameEvent_DealDamage[][], additionalResults: GameEvent[], afterDamage: readonly (() => void)[]) => void,
        consume = true) {
        const hits: Hit[] = events.map((event, originalIndex) => ({
            event, originalEvent: event, originalIndex, amount: event.canDealDamage() ? event.amount : 0,
            appliedOnce: new Set<Registration>(),
        }));
        const remaining = new Map([...this.rules].map(rule => [rule,
            rule.effect.kind === DamagePreventionKind.PerPoint ? rule.effect.capacity() : rule.remaining]));
        const players = choices.turnOrder();
        const reportedSources = new Set<CardObject>();
        const applied = (rule: Registration) => {
            if (consume && !reportedSources.has(rule.by.object)) {
                reportedSources.add(rule.by.object);
                this.applied(rule.by.object);
            }
        };
        const additionalResults: GameEvent[] = [];
        const afterDamage: (() => void)[] = [];

        const applicationsFor = (player: Player): Application[] => {
            const applications: Application[] = [];
            for (const [rule, capacity] of remaining) {
                if (capacity <= 0)
                    continue;
                const applicable = hits.filter(hit => hit.amount > 0 && hit.event.affectedPlayer === player
                    && !hit.appliedOnce.has(rule) && this.matches(rule, hit.event, hit.originalEvent, hit.amount));
                if (!applicable.length)
                    continue;

                const { effect } = rule;
                if (isPoints(effect)) {
                    applications.push({ rule, hits: applicable, capacity });
                } else {
                    for (const hit of applicable) {
                        const additionalHit = effect.kind === DamageReplacementKind.AdditionalHit
                            ? effect.createHit(hit.event.withAmount(hit.amount)) : undefined;
                        applications.push({ rule, hits: [hit], capacity, additionalHit });
                    }
                }
            }
            return applications;
        };

        const apply = (application: Application, player: Player, resume: () => void, competing = false): boolean => {
            const { rule, hits: eligible, capacity, additionalHit } = application;
            const { effect } = rule;
            if (additionalHit) {
                const [hit] = eligible;
                remaining.set(rule, 0);
                applied(rule);
                // CR 614.6, 616.1f: Damage supplied by a replacement joins the same event.
                if (additionalHit.canDealDamage())
                    hits.push({ event: additionalHit, originalEvent: additionalHit, originalIndex: hit.originalIndex,
                        amount: additionalHit.amount, appliedOnce: new Set(hit.appliedOnce) });
                return true;
            }
            if (effect.kind === DamageReplacementKind.BeforeDamage) {
                remaining.set(rule, 0);
                if (consume) {
                    applied(rule);
                    effect.apply();
                    // CR 616.1f: Turning a permanent face up can enable or remove other replacements.
                    for (const entry of remaining.keys()) if (!this.rules.has(entry)) remaining.delete(entry);
                    for (const entry of this.rules) {
                        if (!remaining.has(entry)) remaining.set(entry, entry.effect.kind === DamagePreventionKind.PerPoint
                            ? entry.effect.capacity() : entry.remaining);
                    }
                }
                return true;
            }
            if (effect.kind === DamageReplacementKind.ChangeAmount) {
                const [hit] = eligible;
                hit.appliedOnce.add(rule);
                hit.amount = effect.replaceAmount(hit.event.withAmount(hit.amount)) ?? hit.amount;
                applied(rule);
                return true;
            }
            const destination = "destination" in effect ? effect.destination : undefined;
            // A live selection can be empty when a pending replacement choice resumes.
            if (effect.kind === DamageRedirectionKind.EveryHit && !destination)
                return true;
            const spend = (hit: Hit, amount: number) => {
                if (!amount) return;
                // 615.12–12a: Apply the additional instruction once even when the damage itself cannot be prevented.
                if (effect.kind === DamagePreventionKind.PerPoint && !this.canModify(hit.event, rule.by)) {
                    hit.appliedOnce.add(rule);
                    return;
                }
                applied(rule);
                hit.amount -= amount;
                if (destination) {
                    // 614.5: All portions of the original hit share the redirection history.
                    hit.appliedOnce.add(rule);
                    // 614.9: The redirected portion has the original source and a new recipient.
                    const redirected = hits.find(other => other.originalEvent === hit.originalEvent && other.originalIndex === hit.originalIndex
                        && other.event.recipient === destination);
                    if (redirected)
                        redirected.amount += amount;
                    else
                        hits.push({ ...hit, event: hit.event.withRecipient(destination, amount), amount });
                }
            };

            if (!isPoints(effect)) {
                const [hit] = eligible;
                let amount = hit.amount;
                if (effect.kind === DamagePreventionKind.NextHit) {
                    amount -= effect.allBut ?? 0;
                    const { onPrevented } = effect;
                    // CR 120.4c–d, 615.5: These results are part of the simultaneous damage event.
                    if (consume && onPrevented)
                        additionalResults.push(...onPrevented(amount));
                }
                if (effect.kind === DamagePreventionKind.NextHit || effect.kind === DamageRedirectionKind.NextHit)
                    remaining.set(rule, 0);
                spend(hit, amount);
                return true;
            }

            // 615.7 and 616.1: The affected player allocates a limited effect among simultaneous sources.
            const totalDamage = eligible.reduce((total, hit) => total + hit.amount, 0);
            // A "for each 1 damage" instruction can be ordered one point at a time against another shield.
            const onePoint = consume && competing && effect.kind === DamagePreventionKind.PerPoint
                && eligible.every(hit => this.canModify(hit.event, rule.by));
            const total = Math.min(capacity, onePoint ? 1 : totalDamage);
            if (consume && effect.kind === DamagePreventionKind.PerPoint)
                afterDamage.push(() => effect.onApplied(total));
            if (total < totalDamage && new Set(eligible.map(hit => hit.event.source)).size > 1) {
                const action = effect.kind === DamageRedirectionKind.Points ? DamageAllocationAction.Redirect : DamageAllocationAction.Prevent;
                choices.allocate(player, eligible.map(hit => hit.event.withAmount(hit.amount)), total, action, amounts => {
                    eligible.forEach((hit, index) => spend(hit, amounts[index]));
                    remaining.set(rule, capacity - total);
                    resume();
                });
                return false;
            }

            let unspent = total;
            for (const hit of eligible) {
                const amount = Math.min(hit.amount, unspent);
                spend(hit, amount);
                unspent -= amount;
            }
            remaining.set(rule, capacity - total);
            return true;
        };

        const advance = () => {
            // 101.4 and 616.1: Resolve choices in turn order and recheck after damage changes recipients.
            for (;;) {
                let player: Player;
                let applications: Application[] = [];
                for (player of players) {
                    applications = applicationsFor(player);
                    if (applications.length)
                        break;
                }
                if (!applications.length)
                    break;
                const options = applications.filter((entry, index) => !applications.slice(0, index)
                    .some(previous => this.equivalent(previous, entry)));
                const independent = options.find(entry => options.every(other => entry === other
                    || this.independent(entry, other)));
                if (!independent) {
                    choices.chooseEffect(player, options.map(entry => this.describe(entry)), index => {
                        if (apply(options[index], player, advance, true))
                            advance();
                    });
                    return;
                }

                if (!apply(independent, player, advance))
                    return;
            }

            if (consume) {
                for (const [rule, capacity] of remaining) {
                    const { effect } = rule;
                    // A static effect reads a fresh capacity for the next damage event.
                    if (effect.kind === DamagePreventionKind.PerPoint) continue;
                    // CR 615.3: A shield for this event expires with it, even if points remain.
                    const expired = effect.kind === DamagePreventionKind.Points && events.some(event => event === effect.target);
                    rule.remaining = capacity;
                    if (!capacity || expired)
                        this.rules.delete(rule);
                }
            }

            const resolved = events.map<GameEvent_DealDamage[]>(() => []);
            for (const { event, originalIndex, amount } of hits) {
                if (amount > 0)
                    resolved[originalIndex].push(event.withAmount(amount));
            }
            // Each original hit's completion callback runs once, after all of its remaining damage.
            if (consume) resolved.forEach((portions, index) => {
                const last = portions.at(-1);
                if (!last) return;
                last.callback = events[index].callback;
                for (const event of portions.slice(0, -1))
                    event.callback = undefined;
            });
            commit(resolved, additionalResults, afterDamage);
        };
        advance();
    }

    private matches({ effect, by }: Registration, hit: GameEvent_DealDamage, originalEvent: GameEvent_DealDamage, amount = hit.amount): boolean {
        if (effect.kind === DamagePreventionKind.PerPoint)
            return hit.recipient === effect.recipient;
        // CR 609.7a: A chosen permanent spell also identifies the permanent it becomes.
        if ("source" in effect && hit.source !== effect.source && hit.source !== effect.source.resolvedDamageSource)
            return false;
        if (effect.kind === DamageReplacementKind.BeforeDamage) return effect.matches(hit);
        if (effect.kind === DamageReplacementKind.AdditionalHit) return hit.recipient === effect.recipient;
        if (effect.kind === DamageReplacementKind.ChangeAmount) return effect.replaceAmount(hit.withAmount(amount)) !== undefined;
        if ("destination" in effect) {
            const { destination } = effect;
            return !!destination && destination !== hit.recipient && hit.canDealDamage(destination)
                && (effect.kind === DamageRedirectionKind.EveryHit ? effect.matches(hit) : hit.recipient === effect.recipient)
                && this.canModify(hit, by, hit.withRecipient(destination, amount));
        }
        if (!this.canModify(hit, by))
            return false;
        // CR 614.9, 615.1: Redirected portions still belong to the original damage event.
        if (effect.kind === DamagePreventionKind.Points)
            return effect.target === hit.recipient || effect.target === originalEvent;

        // CR 609.7b: If the shield would prevent nothing, it remains available.
        if (effect.kind === DamagePreventionKind.NextHit && (hit.recipient !== effect.recipient || amount <= (effect.allBut ?? 0)))
            return false;

        // 609.7b and 615.9: Recheck the source's required qualities as damage would be dealt.
        return effect.matches?.(hit) ?? true;
    }

    private independent(a: Application, b: Application): boolean {
        const couldEnable = ({ rule, hits, additionalHit }: Application, other: Registration) => {
            const { effect } = rule;
            return hits.some(hit => {
                if (hit.appliedOnce.has(other)) return false;
                if (additionalHit) return this.matches(other, additionalHit, additionalHit);
                return "destination" in effect && this.matches(other, hit.event.withRecipient(effect.destination, hit.amount), hit.originalEvent);
            });
        };
        const repeatable = a.rule.effect.kind === DamageRedirectionKind.EveryHit || a.rule.effect.kind === DamagePreventionKind.EveryHit
            || a.rule.effect.kind === DamageReplacementKind.ChangeAmount;
        return (a.rule !== b.rule || repeatable) && !a.hits.some(hit => b.hits.includes(hit))
            && !couldEnable(a, b.rule) && !couldEnable(b, a.rule);
    }

    private equivalent(a: Application, b: Application): boolean {
        const first = a.rule.effect;
        const second = b.rule.effect;
        if (first.kind === DamagePreventionKind.EveryHit && second.kind === DamagePreventionKind.EveryHit)
            return a.hits[0] === b.hits[0];
        if (first.kind !== second.kind || a.rule.by.object !== b.rule.by.object)
            return false;
        if (first.kind === DamagePreventionKind.Points && second.kind === DamagePreventionKind.Points)
            return first.target === second.target && a.rule.by.ability === b.rule.by.ability
                && a.capacity === b.capacity
                && a.hits.every(hit => b.hits.includes(hit)) && a.hits.length === b.hits.length;
        if (first.kind === DamageRedirectionKind.Points && second.kind === DamageRedirectionKind.Points)
            return first.recipient === second.recipient && first.destination === second.destination
                && a.rule.by.ability?.def === b.rule.by.ability?.def && a.capacity === b.capacity
                && a.hits.every(hit => b.hits.includes(hit)) && a.hits.length === b.hits.length;
        if (first.kind === DamagePreventionKind.NextHit && second.kind === DamagePreventionKind.NextHit) {
            const sameKey = first.equivalenceKey !== undefined
                && first.equivalenceKey === second.equivalenceKey
                && first.allBut === second.allBut && first.onPrevented === second.onPrevented
                && a.rule.by.ability?.def === b.rule.by.ability?.def;
            return (a.rule === b.rule || sameKey)
                && first.recipient === second.recipient && first.source === second.source
                && a.hits[0].event.source === b.hits[0].event.source && a.hits[0].amount === b.hits[0].amount;
        }
        return false;
    }

    private describe({ rule, hits, capacity, additionalHit }: Application): string {
        const name = rule.by.object.name;
        const { event, amount } = hits[0];
        if (additionalHit) return `${name} · deal ${additionalHit.amount} damage to ${additionalHit.recipientName}`;
        if (rule.effect.kind === DamageReplacementKind.BeforeDamage) return rule.effect.label;
        if (rule.effect.kind === DamageReplacementKind.ChangeAmount)
            return `${name} · change damage to ${rule.effect.replaceAmount(event.withAmount(amount))}`;
        if (rule.effect.kind === DamagePreventionKind.PerPoint)
            return `${name} · ${rule.effect.label}`;
        if (rule.effect.kind === DamageRedirectionKind.EveryHit || rule.effect.kind === DamageRedirectionKind.NextHit) {
            const { destination } = rule.effect;
            const to = "card" in destination ? destination.logName : event.getRecipientName(destination);
            return `${name} · redirect ${amount} damage from ${event.source.logName} to ${to}`;
        }
        if (rule.effect.kind === DamageRedirectionKind.Points)
            return `${name} · redirect ${capacity} damage from ${event.recipientName} to ${event.getRecipientName(rule.effect.destination)}`;
        if (rule.effect.kind === DamagePreventionKind.Points)
            return "recipient" in rule.effect.target ? `${name} · prevent up to ${capacity} of this damage`
                : `${name} · ${capacity}-point shield for ${event.recipientName}`;
        const prevented = amount - (rule.effect.kind === DamagePreventionKind.NextHit ? rule.effect.allBut ?? 0 : 0);
        return `${name} · prevent ${prevented} damage from ${event.source.name} to ${event.recipientName}`;
    }
}
