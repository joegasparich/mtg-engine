import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import type { CardState } from "@engine/CardState";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import type { CardPredicate } from "~/defs";

type Deposit = { readonly predicate: CardPredicate; readonly mana: ManaAmount };

export class ManaRestrictions {
    constructor(private deposits: Deposit[] = []) {}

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
    spend(spend: Readonly<ManaAmount>, spell?: CardState): Readonly<ManaAmount> {
        const matching = this.matching(spell);
        if (!matching.length) return spend;
        const unrestricted: ManaAmount = [...spend];
        for (const { mana } of matching) {
            for (let type = 0; type < mana.length; type++) {
                const paid = Math.min(mana[type], unrestricted[type]);
                mana[type] -= paid;
                unrestricted[type] -= paid;
            }
        }
        this.deposits = this.deposits.filter(deposit => deposit.mana.some(Boolean));
        return unrestricted;
    }
}
