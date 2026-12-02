import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import type { ManaSpending } from "@engine/ManaSpending";
import { ManaRestrictions,type RestrictedMana } from "@engine/ManaRestrictions";
import type { PlayInstruction } from "@engine/CastingCost";
import type { Ability } from "@engine/abilities";
import { GameEvent_CheckTappedMana } from "@engine/events/GameEvent_CheckTappedMana";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game,type SpecialAction } from "@engine/Game";
import type { CardObject,Permanent } from "@engine/GameObject";
import { type ManaAmount,type ManaCost,type ManaPaymentCost,ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";
import { CardType } from "~/defs";

interface ManaActivation {
    permanent: Permanent;
    ability: Ability;
    spend: ManaAmount;
    adds: ManaAmount;
    restricted?: readonly RestrictedMana[];
}

type ManaActionUses = { action: SpecialAction; count: number };

export interface SelectedManaPayment {
    special?: ManaActionUses;
    activations: readonly ManaActivation[];
    spend: ManaAmount;
}

export interface RequiredManaSpend {
    readonly unrestricted: Readonly<ManaAmount>;
    readonly restricted: Readonly<ManaAmount>;
}

export enum ManaSelectionMode {
    SpendProduced,
    Unrestricted,
    Automatic,
}

type Source = Omit<ManaActivation, "spend"> & {
    cost: ManaCost;
    required: ManaAmount;
    requiredRestricted?: readonly RestrictedMana[];
};
type Funds = { pool: ManaAmount; produced: ManaAmount; requiredRestricted?: ManaAmount; restricted: ManaRestrictions };

const empty = (): ManaAmount => [0, 0, 0, 0, 0, 0];

function afterActivations(initial: Funds, activations: readonly ManaActivation[]) {
    return activations.reduce((funds, activation) => afterActivation(funds, activation, activation.spend), initial);
}

function afterActivation(funds: Funds, source: Pick<Source, "adds" | "restricted" | "requiredRestricted"> & Partial<Pick<Source, "required">>,
    spend: ManaAmount): Funds {
    const pool = empty();
    const produced = empty();
    for (let i = 0; i < 6; i++) {
        pool[i] = funds.pool[i] - spend[i] + source.adds[i];
        produced[i] = Math.max(0, funds.produced[i] - spend[i]) + (source.required?.[i] ?? 0);
    }
    const restricted = source.restricted?.length ? funds.restricted.copy() : funds.restricted;
    // CR 106.6: Mana restricted to certain spells does not fund other mana abilities.
    for (const { mana, predicate } of source.restricted ?? []) {
        restricted.add(mana, predicate);
        mana.forEach((amount, index) => { pool[index] -= amount; });
    }
    let requiredRestricted = funds.requiredRestricted;
    if (source.requiredRestricted?.length) {
        requiredRestricted = funds.requiredRestricted ? [...funds.requiredRestricted] : empty();
        for (const { mana } of source.requiredRestricted) {
            ManaUtility.addMana(requiredRestricted, mana);
            mana.forEach((amount, index) => { produced[index] -= amount; });
        }
    }
    return { pool, produced, restricted, requiredRestricted };
}

function minimumSpend(funds: Funds) {
    const minimum: ManaAmount = [...funds.produced];
    if (funds.requiredRestricted) ManaUtility.addMana(minimum, funds.requiredRestricted);
    return minimum;
}

function canUseSource(source: Source, cost: ManaPaymentCost) {
    return !source.requiredRestricted?.some(({ predicate }) => !cost.spell || !matchesCardPredicate(cost.spell, predicate));
}

// Paying a tap cost still leaves an independent sacrifice ability available.
function remainingSources(sources: Source[], used: Source): Source[] {
    return sources.filter(other => other.permanent !== used.permanent
        || (!used.ability.sacrificesSource && used.ability.tapsSource && !other.ability.tapsSource));
}

function manaBounds(pool: ManaAmount, sources: Source[]) {
    const byType: ManaAmount = [...pool];
    let total = ManaUtility.asGeneric(pool);
    // CR 107.5: All {T} abilities of a permanent compete for the same tap.
    // A separate sacrifice ability may still be available after tapping it.
    const groups = Map.groupBy(sources, source => source.ability.tapsSource ? source.permanent : source.ability);
    for (const alternatives of groups.values()) {
        const best = empty();
        let bestTotal = 0;
        for (const { adds } of alternatives) {
            adds.forEach((n, i) => { best[i] = Math.max(best[i], n); });
            bestTotal = Math.max(bestTotal, ManaUtility.asGeneric(adds));
        }
        ManaUtility.addMana(byType, best);
        total += bestTotal;
    }
    return { byType, total };
}

// Identical lands are interchangeable for affordability, but have distinct choices in the UI.
function inventoryKey(sources: Source[], tapWeights: ReadonlyMap<Permanent, number>) {
    const groups = new Map<Permanent, string[]>();
    for (const { permanent, ability, cost, adds, required, restricted, requiredRestricted } of sources) {
        let group = groups.get(permanent);
        if (!group) groups.set(permanent, group = []);
        group.push(JSON.stringify([tapWeights.get(permanent) ?? 0, cost, adds, required, ability.tapsSource,
            ability.sacrificesSource, restricted, requiredRestricted]));
    }
    return [...groups.values()].map(group => group.join("+")).sort().join(";");
}
export class ManaPaymentSelection {
    private readonly sources: Source[];
    private readonly initial: Funds;
    private readonly tapWeights = new Map<Permanent, number>();
    readonly spending: ManaSpending;
    constructor(private readonly player: Player, allowSource: (permanent: Permanent) => boolean, reserved?: CardObject,
        private readonly mode = ManaSelectionMode.SpendProduced) {
        this.spending = GameEvent_CheckManaSpending.forPlayer(player);
        this.initial = { pool: player.unrestrictedMana(), produced: empty(), restricted: player.manaRestrictionsSnapshot() };
        this.sources = player.battlefield.objects.filter(p => p.controller === player && allowSource(p)).flatMap(permanent =>
            permanent.abilities.filter(ability => ability.def.isManaAbility && ability.activator === player
                && (!this.automatic || ability.isFreeTap) && ability.canPayNonmanaActivationCosts() && !(permanent === reserved && ability.sacrificesSource))
                .flatMap(ability => {
                    const cost = ability.activationManaCost();
                    // Word of Command restricts only the mana from the activated ability itself.
                    const required = mode === ManaSelectionMode.SpendProduced ? ability.getPotentialManaOutput() : undefined;
                    return GameEvent_CheckTappedMana.plans(permanent, ability)
                        .map(({ mana, restricted }) => ({ permanent, ability, cost, adds: mana,
                            required: required?.mana ?? empty(), requiredRestricted: required?.restricted, restricted }));
                })
                .filter(source => source.adds.some(n => n > 0)));
        if (this.automatic) {
            // Preserving one mana creature takes precedence over preserving every mana rock.
            const creatureWeight = player.battlefield.objects.length + 1;
            for (const permanent of new Set(this.sources.map(source => source.permanent))) {
                if (!permanent.hasType(CardType.Land))
                    this.tapWeights.set(permanent, permanent.hasType(CardType.Creature) ? creatureWeight : 1);
            }
        }
    }

    private get automatic() { return this.mode === ManaSelectionMode.Automatic; }

    describeAutoPayMana() {
        const { total } = manaBounds(this.player.manaPool, this.sources);
        const sources = Array.from(Map.groupBy(this.sources, source => source.permanent), ([permanent, plans]) => ({
            id: permanent.id, name: permanent.displayName,
            tapOutputs: [...new Set(plans.map(plan => ManaUtility.formatAmount(plan.adds)))],
        }));
        return { total, floating: ManaUtility.formatAmount(this.player.manaPool) || "{0}", sources };
    }

    static forInstruction(player: Player, instruction: PlayInstruction, reserved?: CardObject) {
        return new ManaPaymentSelection(player, instruction.allowManaSource, reserved,
            instruction.mustSpendProducedMana ? ManaSelectionMode.SpendProduced : ManaSelectionMode.Unrestricted);
    }

    static forAutoPay(player: Player, reserved?: CardObject) {
        return new ManaPaymentSelection(player, permanent => permanent !== reserved, undefined, ManaSelectionMode.Automatic);
    }

    static offerForAutoPay(player: Player, cost: ManaPaymentCost, sourceName: string,
        commit: (payment?: SelectedManaPayment) => void, reserved?: CardObject, cancel?: () => void) {
        if (game.infiniteMana || !ManaUtility.getManaValue(cost) || (!game.getManaPaymentActions(player).length
            && !GameEvent_CheckManaSpending.forPlayer(player).hasAlternative(cost)))
            return commit();
        this.forAutoPay(player, reserved).choose(cost, sourceName, commit, false, cancel);
    }

    private withManaAction({ action, count }: ManaActionUses): Funds {
        const pool: ManaAmount = [...this.initial.pool];
        const adds = action.ability.getPotentialMana();
        for (let i = 0; i < pool.length; i++) pool[i] += adds[i] * count;
        return { ...this.initial, pool };
    }

    private maximumUses() {
        return game.getManaPaymentActions(this.player).map(action => ({ action, count: action.manaPaymentUses() }));
    }

    upperManaBound(cost?: ManaPaymentCost) {
        // A spell's announced X can change which restrictions it meets. Include all restricted
        // mana in the bound and let the payment check for each chosen X enforce eligibility.
        const forCost = (pool: ManaAmount) => {
            if (!cost?.spell) return pool;
            const all: ManaAmount = [...pool];
            ManaUtility.addMana(all, this.initial.restricted.total());
            return all;
        };
        const upper = manaBounds(forCost(this.initial.pool), this.sources);
        // Multiple copies of a permission can draw on the same payment resource.
        for (const use of this.maximumUses()) {
            const other = manaBounds(forCost(this.withManaAction(use).pool), this.sources);
            upper.total = Math.max(upper.total, other.total);
            upper.byType.forEach((n, i) => { upper.byType[i] = Math.max(n, other.byType[i]); });
        }
        return upper;
    }

    canPay(cost: ManaPaymentCost) {
        return this.canPayWithSources(cost) || this.maximumUses().some(use =>
            !!this.planFrom(cost, this.withManaAction(use), this.sources, new Set()));
    }

    canPayWithSources(cost: ManaPaymentCost) {
        return !!this.planFrom(cost, this.initial, this.sources, new Set());
    }

    findActivations(cost: ManaPaymentCost, funds = this.initial) {
        const search = (budget: number) => this.planFrom(cost, funds, this.sources, new Set(), budget);
        let best = search(0);
        if (best || !this.tapWeights.size) return best;
        best = search(Infinity);
        if (!best) return;

        const weight = (plan: ManaActivation[]) => plan.reduce((sum, { permanent }) => sum + (this.tapWeights.get(permanent) ?? 0), 0);
        let minimum = 1;
        let maximum = weight(best);
        while (minimum < maximum) {
            const budget = Math.floor((minimum + maximum) / 2);
            const plan = search(budget);
            if (plan) {
                best = plan;
                maximum = weight(plan);
            } else minimum = budget + 1;
        }
        // Automatic sources have no activation cost beyond tapping, so they can tap in preference order.
        return best.sort((a, b) => (this.tapWeights.get(a.permanent) ?? 0) - (this.tapWeights.get(b.permanent) ?? 0));
    }

    // Forecast one automatic payment on the current board without activating any source.
    previewAutoPayment(cost: ManaPaymentCost) {
        if (!this.automatic) return;
        const activations = this.findActivations(cost);
        if (!activations) return;
        const funded = afterActivations(this.initial, activations);
        const unrestricted = [...funded.pool] as ManaAmount;
        const restricted = funded.restricted.copy();
        const spend = this.spending.automaticPayment(cost, restricted.spendable(unrestricted, cost.spell));
        if (!spend) return;
        restricted.spend(spend, cost.spell).forEach((n, i) => { unrestricted[i] -= n; });
        const floating = restricted.total();
        ManaUtility.addMana(floating, unrestricted);
        const tapped = new Set(activations.map(a => a.permanent));
        const remaining = this.sources.filter(source => !tapped.has(source.permanent));
        return {
            floating, tapped: Array.from(tapped, permanent => permanent.id), remaining: manaBounds(floating, remaining),
            canFund: (responseCost: ManaPaymentCost, useFloating = true) =>
                !!this.planFrom(responseCost, useFloating
                    ? { pool: unrestricted, produced: empty(), restricted }
                    : { pool: empty(), produced: empty(), restricted: new ManaRestrictions() }, remaining, new Set()),
        };
    }

    private planFrom(cost: ManaPaymentCost, funds: Funds, sources: Source[], misses: Set<string>, budget = Infinity): ManaActivation[] | undefined {
        const available = funds.restricted.spendable(funds.pool, cost.spell);
        const minimum = minimumSpend(funds);
        if (!this.spending.exactPayments(cost, available, minimum).next().done) return [];
        sources = sources.filter(source => canUseSource(source, cost));
        if (Number.isFinite(budget) && this.tapWeights.size)
            sources = sources.filter(source => (this.tapWeights.get(source.permanent) ?? 0) <= budget);
        const upper = manaBounds(available, sources);
        if (ManaUtility.getManaValue(cost) > upper.total || !this.spending.canPay(cost, upper.byType)) return;
        const demand = Object.assign(cost.slice() as ManaCost, { spell: cost.spell });
        for (const source of sources) {
            source.cost.forEach((amount, colour) => { demand[colour] += amount; });
        }
        // Even after all future activation costs, excess newly produced mana must not be left over.
        const excess = minimum.reduce((sum, n, i) =>
            sum + (n ? Math.max(0, n - this.spending.specificDemandFor(i, demand)) : 0), 0);
        if (excess > demand[6]) return;

        const key = [funds.pool, available, minimum, funds.requiredRestricted, budget, inventoryKey(sources, this.tapWeights)].join("|");
        if (misses.has(key)) return;
        // Autotap covers coloured pips first, then favours sources covering more of the cost.
        const score = (source: Source) => {
            let specific = 0;
            for (let type = 0; type < source.adds.length; type++) {
                const missing = cost[type] - this.spending.availableAs(available, type, cost);
                if (missing > 0) specific += Math.min(missing, this.spending.availableAs(source.adds, type, cost));
            }
            specific = Math.min(specific, ManaUtility.asGeneric(source.adds));
            return specific * (ManaUtility.getManaValue(cost) + 1) + Math.min(cost[6], ManaUtility.asGeneric(source.adds) - specific);
        };
        const ordered = this.automatic ? sources.toSorted((a, b) => score(b) - score(a)) : sources;
        for (const source of ordered) {
            const rest = remainingSources(sources, source);
            for (const spend of this.spending.exactPayments(source.cost, funds.pool)) {
                const next = this.planFrom(cost, afterActivation(funds, source, spend), rest, misses,
                    budget - (this.tapWeights.get(source.permanent) ?? 0));
                if (next) return [{ permanent: source.permanent, ability: source.ability, adds: source.adds, restricted: source.restricted, spend }, ...next];
            }
        }
        misses.add(key);
    }

    choose(cost: ManaPaymentCost, sourceName: string, finish: (payment: SelectedManaPayment) => void, mayDeclineManaAbilities = false, cancel?: () => void) {
        // CR 601.2g: A cast with no mana payment does not open a mana-ability window.
        if (!ManaUtility.getManaValue(cost)) return finish({ activations: [], spend: empty() });
        const actions = this.maximumUses();
        if (!actions.length) return this.chooseSources(cost, sourceName, finish, mayDeclineManaAbilities, this.initial, cancel);
        // Plan optional actions without paying their costs until the player commits the payment.
        const chooseUses = (special?: ManaActionUses) => {
            const funds = special ? this.withManaAction(special) : this.initial;
            const options: { label: string; select(): void }[] = [];
            if (this.planFrom(cost, funds, this.sources, new Set()))
                options.push({ label: "Continue to payment", select: () =>
                    this.chooseSources(cost, sourceName, payment => finish({ ...payment, special }), false, funds, cancel) });
            for (const { action, count } of actions) {
                if ((!special || special.action === action) && (special?.count ?? 0) < count)
                    options.push({ label: action.label, select: () => chooseUses({ action, count: (special?.count ?? 0) + 1 }) });
            }
            if (this.automatic || mayDeclineManaAbilities)
                options.push({ label: "Cancel payment", select: cancel ?? (() => {}) });
            const choice: OptionChoice = {
                kind: ResolutionChoiceKind.Option, player: this.player, sourceName,
                prompt: `Choose mana actions. Mana available: ${ManaUtility.formatAmount(funds.restricted.spendable(funds.pool, cost.spell)) || "{0}"}.`,
                options: options.map(option => option.label),
                submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                    () => Number.isInteger(index) && !!options[index], () => options[index].select()),
            };
            game.openResolutionChoice(choice);
        };
        chooseUses();
    }

    private chooseSources(cost: ManaPaymentCost, sourceName: string, finish: (payment: SelectedManaPayment) => void,
        mayDeclineManaAbilities: boolean, initial: Funds, cancel?: () => void) {
        const available = initial.restricted.spendable(initial.pool, cost.spell);
        if (this.automatic && !this.spending.hasAlternative(cost, manaBounds(available, this.sources).byType)) {
            const activations = this.findActivations(cost, initial);
            if (!activations) return;
            const funded = afterActivations(initial, activations);
            const spend = this.spending.automaticPayment(cost, funded.restricted.spendable(funded.pool, cost.spell));
            if (spend) finish({ activations, spend });
            return;
        }
        const next = (funds: Funds, sources: Source[], activations: ManaActivation[]) => {
            const options: { label: string; select(): void }[] = [];
            for (const spend of this.spending.exactPayments(cost, funds.restricted.spendable(funds.pool, cost.spell), minimumSpend(funds)))
                options.push({ label: `Pay ${ManaUtility.formatAmount(spend) || "{0}"}`, select: () => finish({ activations, spend }) });
            const misses = new Set<string>();
            for (const source of sources) {
                if (!canUseSource(source, cost)) continue;
                const rest = remainingSources(sources, source);
                for (const spend of this.spending.exactPayments(source.cost, funds.pool)) {
                    const after = afterActivation(funds, source, spend);
                    if (!this.planFrom(cost, after, rest, misses)) continue;
                    const activation = { permanent: source.permanent, ability: source.ability, adds: source.adds, restricted: source.restricted, spend };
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
            if (cancel) options.push({ label: "Cancel payment", select: cancel });
            const choice: OptionChoice = {
                kind: ResolutionChoiceKind.Option, player: this.player, sourceName,
                prompt: "Choose how to pay the mana cost.", options: options.map(option => option.label),
                submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                    () => Number.isInteger(index) && !!options[index], () => options[index].select()),
            };
            game.openResolutionChoice(choice);
        };
        next(initial, this.sources, []);
    }

    validate(cost: ManaPaymentCost, payment: SelectedManaPayment): boolean {
        return !!this.requiredSpend(cost, payment);
    }

    requiredSpend(cost: ManaPaymentCost, payment: SelectedManaPayment): RequiredManaSpend | undefined {
        const { special } = payment;
        if (!ManaUtility.getManaValue(cost) && (special || payment.activations.length)) return;
        if (special && (!Number.isSafeInteger(special.count) || special.count <= 0 || !this.maximumUses()
            .some(use => use.action === special.action && use.count >= special.count))) return;
        let funds = special ? this.withManaAction(special) : this.initial;
        let remaining = this.sources;
        for (const { permanent, ability, spend, adds } of payment.activations) {
            const source = remaining.find(s => s.permanent === permanent && s.ability === ability
                && s.adds.every((n, i) => n === adds[i]));
            if (!source || !canUseSource(source, cost) || !this.spending.isExactPayment(source.cost, funds.pool, spend)) return;
            funds = afterActivation(funds, source, spend);
            remaining = remainingSources(remaining, source);
        }
        if (minimumSpend(funds).every((n, i) => n <= payment.spend[i])
            && this.spending.isExactPayment(cost, funds.restricted.spendable(funds.pool, cost.spell), payment.spend))
            return { unrestricted: funds.produced, restricted: funds.requiredRestricted ?? empty() };
    }
}
