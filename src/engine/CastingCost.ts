import type { CardObject } from "@engine/GameObject";
import type { ManaCost } from "@engine/mana";

// A nonmana cost paid with one chosen card. The choice is independent of the spell's targets.
export interface CastingCost {
    readonly prompt: string;
    options(): readonly CardObject[];
    pay(card: CardObject): boolean;
}

export interface CastingPayment {
    readonly card?: CardObject;
    readonly mana?: Readonly<ManaCost>;
}
