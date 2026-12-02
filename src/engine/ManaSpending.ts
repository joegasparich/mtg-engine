import { ManaColour,type ManaAmount,type ManaPaymentCost,ManaUtility } from "./mana";

const types = [ManaColour.W, ManaColour.U, ManaColour.B, ManaColour.R, ManaColour.G, ManaColour.Colourless] as const;
type ManaType = typeof types[number];
const zero: ManaAmount = [0, 0, 0, 0, 0, 0];
const anyType: ReadonlySet<ManaType> = new Set(types);
const unrestrictedTypes = types.map(() => anyType);

// CR 609.4b: Permissions affect which pips mana can pay. Payments always contain the actual mana spent.
export class ManaSpending {
    private readonly sources = types.map(type => new Set<ManaType>([type]));
    private spellUsesAnyType = false;

    allowAnyTypeForSpell() { this.spellUsesAnyType = true; }

    private sourcesFor(cost?: ManaPaymentCost) {
        return cost?.spell && this.spellUsesAnyType ? unrestrictedTypes : this.sources;
    }

    allow(from: ManaType, as: ManaType) {
        // CR 609.4a: "As though" effects can enable one another, in either order.
        for (const sources of this.sources) {
            if (sources.has(as))
                for (const source of this.sources[from]) sources.add(source);
        }
    }

    availableAs(pool: Readonly<ManaAmount>, colour: ManaColour, cost?: ManaPaymentCost): number {
        let available = 0;
        for (const source of this.sourcesFor(cost)[colour]) available += pool[source];
        return available;
    }

    hasAlternative(cost: ManaPaymentCost, pool?: ManaAmount): boolean {
        const sources = this.sourcesFor(cost);
        return types.some(type => cost[type] > (cost.exactSpend?.[type] ?? 0)
            && sources[type].size > 1
            && (!pool || [...sources[type]].filter(source => pool[source] > 0).length > 1));
    }

    specificDemandFor(type: number, cost: ManaPaymentCost): number {
        const sources = this.sourcesFor(cost);
        return types.reduce((sum, pip) => sum + (sources[pip].has(type) ? cost[pip] : 0), 0);
    }

    canPay(cost: ManaPaymentCost, pool: ManaAmount): boolean {
        return !this.exactPayments(cost, pool).next().done;
    }

    isExactPayment(cost: ManaPaymentCost, pool: ManaAmount, spend: ManaAmount): boolean {
        return ManaUtility.isAmount(spend) && spend.every((n, i) => n <= pool[i])
            && ManaUtility.asGeneric(spend) === ManaUtility.getManaValue(cost) && this.canPay(cost, spend);
    }

    automaticPayment(cost: ManaPaymentCost, pool: ManaAmount): ManaAmount | undefined {
        return this.payments(cost, pool, zero, true).next().value;
    }

    exactPayments(cost: ManaPaymentCost, pool: ManaAmount, required: ManaAmount = zero): Generator<ManaAmount> {
        return this.payments(cost, pool, required, false);
    }

    private *payments(cost: ManaPaymentCost, pool: ManaAmount, required: ManaAmount, automatic: boolean): Generator<ManaAmount> {
        if (ManaUtility.getManaValue(cost) > ManaUtility.asGeneric(pool)) return;
        const spent: ManaAmount = [...zero];
        const flexible: ManaType[] = [];
        const sources = this.sourcesFor(cost);
        for (const type of types) {
            if (cost[type] && sources[type].size > 1) {
                spent[type] = cost.exactSpend?.[type] ?? 0;
                flexible.push(type);
            } else spent[type] = cost[type];
            if (spent[type] > pool[type] || required[type] > pool[type]) return;
        }

        // Split an amount between eligible colours without visiting impossible distributions.
        function* allocate(colours: readonly ManaType[], index: number, amount: number,
            done: () => Generator<ManaAmount>): Generator<ManaAmount> {
            if (!amount) return yield* done();
            if (index === colours.length) return;
            const type = colours[index];
            const max = Math.min(amount, pool[type] - spent[type]);
            let other = 0;
            for (let i = index + 1; i < colours.length; ++i) other += pool[colours[i]] - spent[colours[i]];
            for (let n = max; n >= Math.max(0, amount - other); --n) {
                spent[type] += n;
                yield* allocate(colours, index + 1, amount - n, done);
                spent[type] -= n;
            }
        }

        const genericOrder = automatic ? types.toReversed() : types;
        function* assign(index: number): Generator<ManaAmount> {
            if (index < flexible.length) {
                const type = flexible[index];
                const amount = cost[type] - (cost.exactSpend?.[type] ?? 0);
                return yield* allocate([...sources[type]], 0, amount, () => assign(index + 1));
            }

            // Word of Command can require spending particular mana produced during payment.
            const base: ManaAmount = [...spent];
            let generic = cost[ManaColour.Generic];
            for (const type of types) {
                spent[type] = Math.max(base[type], required[type]);
                generic -= spent[type] - base[type];
            }
            if (generic >= 0)
                yield* allocate(genericOrder, 0, generic, function* () { yield [...spent]; });
            for (const type of types) spent[type] = base[type];
        }

        if (!flexible.length) return yield* assign(0);
        const seen = new Set<string>();
        for (const payment of assign(0)) {
            const key = payment.join();
            if (!seen.has(key)) { seen.add(key); yield payment; }
        }
    }
}
