import type { Ability } from "@engine/abilities";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import type { CardObject,Permanent } from "@engine/GameObject";
import { type ManaAmount,type ManaCost,ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";

interface ManaActivation {
    permanent: Permanent;
    ability: Ability;
    spend: ManaAmount;
}

export interface SelectedManaPayment {
    activations: readonly ManaActivation[];
    spend: ManaAmount;
}

type Source = Omit<ManaActivation, "spend"> & { cost: ManaCost; adds: ManaAmount };
type Funds = { pool: ManaAmount; produced: ManaAmount };

const empty = (): ManaAmount => [0, 0, 0, 0, 0, 0];

function afterActivation(funds: Funds, source: Source, spend: ManaAmount): Funds {
    const pool = empty();
    const produced = empty();
    for (let i = 0; i < 6; i++) {
        pool[i] = funds.pool[i] - spend[i] + source.adds[i];
        produced[i] = Math.max(0, funds.produced[i] - spend[i]) + source.adds[i];
    }
    return { pool, produced };
}

// Paying a tap cost still leaves an independent sacrifice ability available.
function remainingSources(sources: Source[], used: Source): Source[] {
    return sources.filter(other => other.permanent !== used.permanent
        || (!used.ability.sacrificesSource && used.ability.tapsSource && !other.ability.tapsSource));
}

// Identical lands are interchangeable for affordability, but have distinct choices in the UI.
function inventoryKey(sources: Source[]) {
    const groups = new Map<Permanent, string[]>();
    for (const { permanent, ability, cost, adds } of sources) {
        let group = groups.get(permanent);
        if (!group) groups.set(permanent, group = []);
        group.push(`${cost}/${adds}/${ability.tapsSource}/${ability.sacrificesSource}`);
    }
    return [...groups.values()].map(group => group.join("+")).sort().join(";");
}
export class ManaPaymentSelection {
    private readonly sources: Source[];
    private readonly initial: Funds;
    constructor(private readonly player: Player, allowSource: (permanent: Permanent) => boolean, reserved?: CardObject) {
        this.initial = { pool: [...player.manaPool], produced: empty() };
        this.sources = player.battlefield.objects.filter(p => p.controller === player && allowSource(p)).flatMap(permanent =>
            permanent.abilities.filter(ability => ability.def.isManaAbility && ability.activator === player
                && ability.canPayNonmanaActivationCosts() && !(permanent === reserved && ability.sacrificesSource))
                .map(ability => ({ permanent, ability, cost: ability.activationManaCost(), adds: ability.getPotentialMana() }))
                .filter(source => source.adds.some(n => n > 0)));
    }

    upperManaBound() {
        const pool: ManaAmount = [...this.initial.pool];
        for (const source of this.sources) ManaUtility.addMana(pool, source.adds);
        return pool;
    }

    canPay(cost: ManaCost) {
        return this.canFinish(cost, this.initial, this.sources);
    }

    private canFinish(cost: ManaCost, funds: Funds, sources: Source[], misses = new Set<string>()): boolean {
        if (!ManaUtility.exactPayments(cost, funds.pool, funds.produced).next().done) return true;
        const upper: ManaAmount = [...funds.pool];
        const demand: ManaCost = [...cost];
        for (const source of sources) {
            ManaUtility.addMana(upper, source.adds);
            source.cost.forEach((amount, colour) => { demand[colour] += amount; });
        }
        // Even after all future activation costs, excess newly produced mana must not be left over.
        const excess = funds.produced.reduce((sum, n, i) => sum + Math.max(0, n - demand[i]), 0);
        if (excess > demand[6] || !ManaUtility.canPay(cost, upper)) return false;

        const key = [funds.pool, funds.produced, inventoryKey(sources)].join("|");
        if (misses.has(key)) return false;
        for (const source of sources) {
            const rest = remainingSources(sources, source);
            for (const spend of ManaUtility.exactPayments(source.cost, funds.pool)) {
                if (this.canFinish(cost, afterActivation(funds, source, spend), rest, misses)) return true;
            }
        }
        misses.add(key);
        return false;
    }

    choose(cost: ManaCost, sourceName: string, finish: (payment: SelectedManaPayment) => void, mayDeclineManaAbilities = false) {
        const next = (funds: Funds, sources: Source[], activations: ManaActivation[]) => {
            const options: { label: string; select(): void }[] = [];
            for (const spend of ManaUtility.exactPayments(cost, funds.pool, funds.produced))
                options.push({ label: `Pay ${ManaUtility.formatAmount(spend) || "{0}"}`, select: () => finish({ activations, spend }) });
            const misses = new Set<string>();
            for (const source of sources) {
                const rest = remainingSources(sources, source);
                for (const spend of ManaUtility.exactPayments(source.cost, funds.pool)) {
                    const after = afterActivation(funds, source, spend);
                    if (!this.canFinish(cost, after, rest, misses)) continue;
                    const activation = { permanent: source.permanent, ability: source.ability, spend };
                    const price = ManaUtility.formatAmount(spend);
                    options.push({
                        label: `${source.permanent.name} #${source.permanent.id} · ${source.ability.activateString ?? "Activate"} · ${price ? `pay ${price}, ` : ""}add ${ManaUtility.formatAmount(source.adds)}`,
                        select: () => next(after, rest, [...activations, activation]),
                    });
                }
            }
            // CR 118.3c: A mandatory play can still depend on an optional mana activation.
            if (mayDeclineManaAbilities && !activations.length && options.length)
                options.push({ label: "Decline to activate mana abilities", select: () => {} });
            if (options.length === 1) return options[0].select();
            if (!options.length) return;
            const choice: OptionChoice = {
                kind: ResolutionChoiceKind.Option, player: this.player, sourceName,
                prompt: "Choose how to pay for the spell.", options: options.map(option => option.label),
                submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                    () => Number.isInteger(index) && !!options[index], () => options[index].select()),
            };
            game.openResolutionChoice(choice);
        };
        next(this.initial, this.sources, []);
    }

    validate(cost: ManaCost, payment: SelectedManaPayment): boolean {
        let funds = this.initial;
        let remaining = this.sources;
        for (const { permanent, ability, spend } of payment.activations) {
            const source = remaining.find(s => s.permanent === permanent && s.ability === ability);
            if (!source || !ManaUtility.isExactPayment(source.cost, funds.pool, spend)) return false;
            funds = afterActivation(funds, source, spend);
            remaining = remainingSources(remaining, source);
        }
        return funds.produced.every((n, i) => n <= payment.spend[i]) && ManaUtility.isExactPayment(cost, funds.pool, payment.spend);
    }
}
