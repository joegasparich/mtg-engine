import type { CheckSource,ChooseReplacement } from "@engine/effects/EffectSystem";
import type { DamageRecipient,GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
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

type DamageMatch = (hit: Pick<GameEvent_DealDamage, "source" | "recipient" | "damageKind">) => boolean;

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
        onPrevented?: (amount: number) => void;
        // Share a key only when the matching conditions are identical for the same ability definition.
        equivalenceKey?: PropertyKey;
    }
    | { kind: DamagePreventionKind.EveryHit; matches: DamageMatch };

export enum DamageReplacementKind {
    BeforeDamage = "BeforeDamage",
}

export type DamageEffect = DamagePrevention | DamageRedirection | {
    kind: DamageReplacementKind.BeforeDamage;
    matches: DamageMatch;
    apply(): void;
    label: string;
};

export type DamagePreventionChoices = {
    turnOrder(): readonly Player[];
    chooseEffect: ChooseReplacement;
    allocate(player: Player, hits: readonly GameEvent_DealDamage[], total: number, action: DamageAllocationAction,
        resume: (amounts: readonly number[]) => void): void;
};

type Registration = { effect: DamageEffect; by: CheckSource; remaining: number };
type Hit = { event: GameEvent_DealDamage; originalIndex: number; amount: number; appliedOnce: Set<Registration> };
type Application = { rule: Registration; hits: Hit[]; capacity: number };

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

    preview(hit: GameEvent_DealDamage): boolean {
        const destinationPlayers = [...this.rules].flatMap(({ effect }) => {
            const destination = "destination" in effect && effect.destination;
            return destination ? [hit.getAffectedPlayer(destination)] : [];
        });
        const players = [...new Set([hit.affectedPlayer, ...destinationPlayers])];
        let willDealDamage = false;
        this.resolve([hit], {
            turnOrder: () => players,
            chooseEffect: (_player, _options, resume) => resume(0),
            allocate: (_player, _hits, total, _action, resume) => resume([total]),
        }, ([resolved]) => { willDealDamage = resolved.length > 0; }, false);
        return willDealDamage;
    }

    resolve(events: readonly GameEvent_DealDamage[], choices: DamagePreventionChoices,
        commit: (resolved: readonly GameEvent_DealDamage[][], afterDamage: readonly (() => void)[]) => void, consume = true) {
        const hits: Hit[] = events.map((event, originalIndex) => ({
            event, originalIndex, amount: event.canDealDamage() ? event.amount : 0,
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
        const afterDamage: (() => void)[] = [];

        const applicationsFor = (player: Player): Application[] => {
            const applications: Application[] = [];
            for (const [rule, capacity] of remaining) {
                if (capacity <= 0)
                    continue;
                const applicable = hits.filter(hit => hit.amount > 0 && hit.event.affectedPlayer === player
                    && !hit.appliedOnce.has(rule) && this.matches(rule, hit.event, events[hit.originalIndex], hit.amount));
                if (!applicable.length)
                    continue;

                if (isPoints(rule.effect))
                    applications.push({ rule, hits: applicable, capacity });
                else
                    applications.push(...applicable.map(hit => ({ rule, hits: [hit], capacity })));
            }
            return applications;
        };

        const apply = (application: Application, player: Player, resume: () => void, competing = false): boolean => {
            const { rule, hits: eligible, capacity } = application;
            const { effect } = rule;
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
                    const redirected = hits.find(other => other.originalIndex === hit.originalIndex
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
                    if (consume && onPrevented)
                        afterDamage.push(() => onPrevented(amount));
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
                    || this.independent(entry, other, events)));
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
            for (const portions of resolved) {
                for (const event of portions.slice(0, -1))
                    event.callback = undefined;
            }
            commit(resolved, afterDamage);
        };
        advance();
    }

    private matches({ effect, by }: Registration, hit: GameEvent_DealDamage, originalEvent: GameEvent_DealDamage, amount = hit.amount): boolean {
        if (effect.kind === DamageReplacementKind.BeforeDamage) return effect.matches(hit);
        if (effect.kind === DamagePreventionKind.PerPoint)
            return hit.recipient === effect.recipient;
        // CR 609.7a: A chosen permanent spell also identifies the permanent it becomes.
        if ("source" in effect && hit.source !== effect.source && hit.source !== effect.source.resolvedDamageSource)
            return false;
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

    private independent(a: Application, b: Application, events: readonly GameEvent_DealDamage[]): boolean {
        const couldRedirectTo = ({ rule, hits }: Application, other: Registration) => {
            const { effect } = rule;
            return "destination" in effect && hits.some(hit =>
                !hit.appliedOnce.has(other) && this.matches(other, hit.event.withRecipient(effect.destination, hit.amount), events[hit.originalIndex]));
        };
        const repeatable = a.rule.effect.kind === DamageRedirectionKind.EveryHit || a.rule.effect.kind === DamagePreventionKind.EveryHit;
        return (a.rule !== b.rule || repeatable) && !a.hits.some(hit => b.hits.includes(hit))
            && !couldRedirectTo(a, b.rule) && !couldRedirectTo(b, a.rule);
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

    private describe({ rule, hits, capacity }: Application): string {
        const name = rule.by.object.name;
        const { event, amount } = hits[0];
        if (rule.effect.kind === DamageReplacementKind.BeforeDamage) return rule.effect.label;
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
