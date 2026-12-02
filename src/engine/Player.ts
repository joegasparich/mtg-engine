import type { GameLossReason } from "@engine/events/GameEvent_LoseGame";
import { countersOn } from "@engine/Counters";
import Card from "@engine/Card";
import { CardObject } from "@engine/GameObject";
import type { CardState } from "@engine/CardState";
import type { RequiredManaSpend } from "@engine/SelectedManaPayment";
import { ManaRestrictions } from "@engine/ManaRestrictions";
import { Battlefield,Graveyard,Hand,Library } from "@engine/Zone";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import type { CardDef,CardPredicate } from "~/defs";
import { cardData } from "~/index";

export enum AutoPassMode {
    None = "None",
    Smart = "Smart",
    All = "All",
}

export default class Player {
    id: number;

    get counters() { return countersOn(this); }
    autoPassMode = AutoPassMode.None;
    life = 20;
    lossReason?: GameLossReason;
    attemptedDrawFromEmptyLibrary = false;
    manaPool: ManaAmount = [0, 0, 0, 0, 0, 0];
    private readonly restrictedMana = new ManaRestrictions();
    lastTurnStartedAt = -1;

    library: Library = new Library();
    hand: Hand = new Hand();
    battlefield: Battlefield = new Battlefield();
    graveyard: Graveyard = new Graveyard();

    zones = [
        this.library,
        this.hand,
        this.battlefield,
        this.graveyard,
    ];

    addMana(mana: Readonly<ManaAmount>, spellRestriction?: CardPredicate) {
        if (spellRestriction) this.restrictedMana.add(mana, spellRestriction);
        ManaUtility.addMana(this.manaPool, mana);
    }

    unrestrictedMana(): ManaAmount {
        const restricted = this.restrictedMana.total();
        return this.manaPool.map((amount, type) => amount - restricted[type]) as ManaAmount;
    }

    spendableMana(spell?: CardState) {
        return this.restrictedMana.spendable(this.unrestrictedMana(), spell);
    }

    manaRestrictionsSnapshot() { return this.restrictedMana.copy(); }

    spendMana(spend: Readonly<ManaAmount>, spell?: CardState, mustSpend?: RequiredManaSpend) {
        // Word of Command may require spending mana produced during the payment.
        const flexible = mustSpend ? spend.map((n, i) => n - mustSpend.unrestricted[i]) as ManaAmount : spend;
        this.restrictedMana.spend(flexible, spell, mustSpend?.restricted);
        spend.forEach((amount, type) => { this.manaPool[type] -= amount; });
    }

    clearMana() {
        this.manaPool.fill(0);
        this.restrictedMana.clear();
    }

    constructor(id: number, deck: readonly (number | CardDef)[], readonly name = `Player ${id}`) {
        this.id = id;
        for (const entry of deck)
            this.library.onEnter(new CardObject(new Card(typeof entry === "number" ? cardData[entry] : entry, this)));
    }

}
