import type Game from "@engine/Game";
import type { CardObject } from "@engine/GameObject";
import { ActionKind,DecisionKind,type PlayerDecision } from "@engine/PlayerDecision";
import { ManaPaymentSelection } from "@engine/SelectedManaPayment";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { ManaUtility } from "@engine/mana";
import { CardType } from "~/defs";

function baseCost(card: CardObject, mode?: number) {
    return GameEvent_CheckManaCost.forSpell(card, 0, card.getSpellTargeter(mode)?.requiredCount ?? 0);
}

export function manaInformation(game: Game, decision: PlayerDecision) {
    if (decision.kind !== DecisionKind.Actions) return {};
    const player = game.players[decision.chooser];
    const offered = new Set(decision.options.filter(o => o.kind === ActionKind.Play).map(o => o.source));
    const spells = player.hand.objects.filter(card => offered.has(card.id) && !card.hasType(CardType.Land));
    const instants = player.hand.objects.filter(card => card.hasType(CardType.Instant)).map(card => ({
        id: card.id, name: card.displayName, cost: baseCost(card),
    }));
    const selection = ManaPaymentSelection.forAutoPay(player);
    const spellPaymentPreviews = spells.map(card => {
        const spell = { id: card.id, name: card.displayName };
        const responses = instants.filter(instant => instant.id !== card.id);
        if (game.infiniteMana)
            return { spell, unlimitedMana: true, affordableInstants: responses.map(i => i.name) };
        // When a cast has further choices, identify the assumptions behind the first fundable preview.
        const modes = card.def.spellModes?.map((_, i) => i).filter(i => card.canChooseSpellMode(i)) ?? [undefined];
        for (const mode of modes) {
            const cost = baseCost(card, mode);
            const extra = card.getCastingCost(mode);
            for (const reserved of extra ? extra.options() : [undefined]) {
                const payer = reserved ? ManaPaymentSelection.forAutoPay(player, reserved) : selection;
                const preview = payer.previewAutoPayment(cost);
                if (!preview) continue;
                const available = responses.filter(i => i.id !== reserved?.id);
                const affordableInstants = available.filter(i => preview.canFund(i.cost, preview.floating)).map(i => i.name);
                return {
                    spell, assumedModeIndex: mode, additionalCostCard: reserved?.id,
                    sourcesTapped: preview.tapped, floatingMana: ManaUtility.formatAmount(preview.floating) || "{0}",
                    totalManaLeft: preview.remaining.total, independentColorMaxima: ManaUtility.formatAmount(preview.remaining.byType) || "{0}",
                    affordableInstants,
                    // CR 106.4: Floating mana empties as each step or phase ends.
                    affordableAfterManaEmpties: preview.floating.some(n => n > 0)
                        ? available.filter(i => preview.canFund(i.cost, [0, 0, 0, 0, 0, 0])).map(i => i.name) : affordableInstants,
                };
            }
        }
        return { spell, pending: "No ordinary auto-payment preview for these choices." };
    });
    return { availableMana: { ...selection.describeAutoPayMana(), unlimited: game.infiniteMana }, spellPaymentPreviews };
}
