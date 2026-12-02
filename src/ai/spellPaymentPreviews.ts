import type Game from "@engine/Game";
import { ActionKind,DecisionKind,type PlayerDecision } from "@engine/PlayerDecision";
import { ManaPaymentSelection } from "@engine/SelectedManaPayment";
import { baseSpellCost,previewSpellPayment } from "@engine/spellPaymentPreview";
import { ManaUtility } from "@engine/mana";
import { CardType } from "~/defs";

export function manaInformation(game: Game, decision: PlayerDecision) {
    if (decision.kind !== DecisionKind.Actions) return {};
    const player = game.players[decision.chooser];
    const offered = new Set(decision.options.filter(o => o.kind === ActionKind.Play).map(o => o.source));
    const castable = [...player.hand.objects, ...(game.commander?.zone.objects ?? [])];
    const spells = castable.filter(card => offered.has(card.id) && !card.hasType(CardType.Land));
    const instants = player.hand.objects.filter(card => card.hasType(CardType.Instant)).map(card => ({
        id: card.id, name: card.displayName, cost: baseSpellCost(card),
    }));
    const selection = ManaPaymentSelection.forAutoPay(player);
    const spellPaymentPreviews = spells.map(card => {
        const spell = { id: card.id, name: card.displayName };
        const responses = instants.filter(instant => instant.id !== card.id);
        if (game.infiniteMana)
            return { spell, unlimitedMana: true, affordableInstants: responses.map(i => i.name) };
        const payment = previewSpellPayment(card, selection);
        if (!payment) return { spell, pending: "No ordinary auto-payment preview for these choices." };
        const { mode, reserved, preview } = payment;
        const available = responses.filter(i => i.id !== reserved?.id);
        const affordableInstants = available.filter(i => preview.canFund(i.cost)).map(i => i.name);
        return {
            spell, assumedModeIndex: mode, additionalCostCard: reserved?.id,
            sourcesTapped: preview.tapped, floatingMana: ManaUtility.formatAmount(preview.floating) || "{0}",
            totalManaLeft: preview.remaining.total, independentColorMaxima: ManaUtility.formatAmount(preview.remaining.byType) || "{0}",
            affordableInstants,
            // CR 106.4: Floating mana empties as each step or phase ends.
            affordableAfterManaEmpties: preview.floating.some(n => n > 0)
                ? available.filter(i => preview.canFund(i.cost, false)).map(i => i.name) : affordableInstants,
        };
    });
    return { availableMana: { ...selection.describeAutoPayMana(), unlimited: game.infiniteMana }, spellPaymentPreviews };
}
