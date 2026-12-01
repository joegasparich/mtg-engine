import type { SelectedManaPayment } from "@engine/SelectedManaPayment";
import type { CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import type { ManaCost } from "@engine/mana";

// A nonmana cost paid with one chosen card. The choice is independent of the spell's targets.
export interface CastingCost {
    readonly prompt: string;
    options(): readonly CardObject[];
    pay(card: CardObject): boolean;
}

// CR 608.2g: The permission lasts only while its source is resolving.
export interface PlayInstruction {
    readonly source: Spell | StackAbility;
    readonly faceDown?: { readonly description: string };
    readonly card: CardObject;
    readonly mustSpendProducedMana?: boolean;
    readonly allowManaSource: (permanent: Permanent) => boolean;
    onCast(spell: Spell): void;
}

export interface CastingPayment {
    readonly selectedMana?: SelectedManaPayment;
    readonly card?: CardObject;
    readonly mana?: Readonly<ManaCost>;
}
