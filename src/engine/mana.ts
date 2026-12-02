import type { CardState } from "@engine/CardState";

export enum ManaColour {
    W, U, B, R, G, Colourless, Generic
}
export type ManaAmount = [
    white: number,
    blue: number,
    black: number,
    red: number,
    green: number,
    colorless: number
];
export type ManaCost = [
    white: number,
    blue: number,
    black: number,
    red: number,
    green: number,
    colorless: number,
    generic: number
];
export type ManaPaymentCost = Readonly<ManaCost> & {
    /** Portion of the coloured amounts that the player explicitly chose to spend on {X}. */
    readonly exactSpend?: Readonly<ManaAmount>;
    readonly spell?: CardState;
};
export type Mana = ManaAmount | ManaCost;

export namespace ManaUtility {
    const manaStringCache = new Map<string, Mana>();

    export function isAmount(value: unknown): value is Readonly<ManaAmount> {
        return Array.isArray(value) && value.length === ManaColour.Generic
            && value.every(amount => Number.isSafeInteger(amount) && amount >= 0);
    }

    export function addMana(pool: Mana, added: Readonly<Mana>) {
        for (let i = 0; i < 6; i++) {
            pool[i] += added[i];
        }
    }

    export function parseManaString<T extends ManaCost | ManaAmount>(manaString: string): Readonly<T> {
        if (manaStringCache.has(manaString))
            return manaStringCache.get(manaString) as T;

        const mana: Mana = [0, 0, 0, 0, 0, 0, 0];
        const pips = manaString.split("}").slice(0, -1).map(c => c.substring(1));
        for (const pip of pips) {
            switch (pip) {
                case "W": mana[0]++; break;
                case "U": mana[1]++; break;
                case "B": mana[2]++; break;
                case "R": mana[3]++; break;
                case "G": mana[4]++; break;
                case "C": mana[5]++; break;
                case "X": break; // 107.3g: The fixed portion of a cost treats X as zero.
                default:  mana[6] += parseInt(pip); break;
            }
        }

        manaStringCache.set(manaString, [...mana]);

        return mana as T;
    }

    export function countVariableSymbols(manaString?: string): number {
        return manaString?.match(/\{X\}/g)?.length ?? 0;
    }

    // 202.3: Mana value totals the mana in the object's current mana cost.
    export function getManaValue(cost?: Readonly<ManaCost>): number {
        return cost?.reduce((total, amount) => total + amount, 0) ?? 0;
    }

    export function withX(cost: Readonly<ManaCost>, symbols: number, x: number, colour = ManaColour.Generic): ManaCost {
        const total: ManaCost = [...cost];
        total[colour] += symbols * x;
        return total;
    }

    const symbols = ["W", "U", "B", "R", "G", "C"];
    export function formatAmount(mana: Readonly<ManaAmount>, { repeatLimit = 10 } = {}) {
        return mana.map((amount, colour) => amount > repeatLimit ? `${amount}×{${symbols[colour]}}` : `{${symbols[colour]}}`.repeat(amount)).join("");
    }

    export function asGeneric(mana: Readonly<ManaAmount>): number {
        return mana.reduce((a, b) => a + b, 0);
    }
}
