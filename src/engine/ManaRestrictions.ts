import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import type { CardState } from "@engine/CardState";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import type { CardPredicate } from "~/defs";

export type RestrictedMana = { readonly predicate: CardPredicate; readonly mana: ManaAmount };

export class ManaRestrictions {
    constructor(private deposits: RestrictedMana[] = []) {}

    add(mana: Readonly<ManaAmount>, predicate: CardPredicate) {
        this.deposits.push({ mana: [...mana], predicate: structuredClone(predicate) });
    }

    copy() {
        return new ManaRestrictions(this.deposits.map(({ predicate, mana }) => ({ predicate, mana: [...mana] })));
    }

    clear() { this.deposits = []; }

    total() {
        const total: ManaAmount = [0, 0, 0, 0, 0, 0];
        for (const deposit of this.deposits) ManaUtility.addMana(total, deposit.mana);
        return total;
    }

    private matching(spell?: CardState) {
        return spell ? this.deposits.filter(deposit => matchesCardPredicate(spell, deposit.predicate)) : [];
    }

    spendable(unrestricted: ManaAmount, spell?: CardState) {
        const matching = this.matching(spell);
        if (!matching.length) return unrestricted;
        const available: ManaAmount = [...unrestricted];
        for (const deposit of matching) ManaUtility.addMana(available, deposit.mana);
        return available;
    }

    // CR 106.6: Permissions apply to individual amounts of mana and leave the mana's colour intact.
    spend(spend: Readonly<ManaAmount>, spell?: CardState, required?: Readonly<ManaAmount>): Readonly<ManaAmount> {
        const matching = this.matching(spell);
        if (!matching.length) return spend;
        const unrestricted: ManaAmount = [...spend];
        const pay = (deposits: readonly RestrictedMana[], remaining: ManaAmount) => {
            for (const { mana } of deposits) {
                for (let type = 0; type < mana.length; type++) {
                    const paid = Math.min(mana[type], remaining[type]);
                    mana[type] -= paid;
                    remaining[type] -= paid;
                }
            }
        };
        if (required?.some(Boolean)) {
            // A casting instruction can require the matching mana deposited during this payment.
            const olderMana = [...required] as ManaAmount;
            pay(matching.toReversed(), olderMana);
            unrestricted.forEach((amount, i) => { unrestricted[i] = amount - required[i] + olderMana[i]; });
        }
        pay(matching, unrestricted);
        this.deposits = this.deposits.filter(deposit => deposit.mana.some(Boolean));
        return unrestricted;
    }
}
