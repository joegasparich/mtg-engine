import type { CardObject } from "./GameObject";
import { ManaPaymentSelection } from "./SelectedManaPayment";
import { GameEvent_CheckManaCost } from "./events/GameEvent_CheckManaCost";

export function baseSpellCost(card: CardObject, mode?: number) {
    return GameEvent_CheckManaCost.forSpell(card, 0, card.getSpellTargeter(mode)?.requiredCount ?? 0);
}

// Before the cast is announced, assume X = 0 and the first fundable mode and additional cost.
export function previewSpellPayment(card: CardObject, selection = ManaPaymentSelection.forAutoPay(card.owner)) {
    const modes = card.def.spellModes?.map((_, i) => i).filter(i => card.canChooseSpellMode(i)) ?? [undefined];
    for (const mode of modes) {
        const cost = baseSpellCost(card, mode);
        const extra = card.getCastingCost(mode);
        for (const reserved of extra ? extra.options() : [undefined]) {
            const payer = reserved ? ManaPaymentSelection.forAutoPay(card.owner, reserved) : selection;
            const preview = payer.previewAutoPayment(cost);
            if (preview) return { mode, reserved, preview };
        }
    }
}
