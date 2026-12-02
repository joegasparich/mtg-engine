import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import { observeResult } from "@engine/ActionResult";
import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import { chooseActivationCardCost } from "@engine/abilities/activationCardChoice";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { AbilityActivationTiming,GameEvent_ActivateAbility } from "@engine/events/GameEvent_ActivateAbility";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { type ManaPaymentChoice,ManaPaymentDecision,type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { Spell } from "@engine/GameObject";
import { type ManaCost,ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ChooseManaPayment extends AbilityPart_Effect {
    cost: string;
    times?: AbilityAmount;
    allowZeroTimes = false;
    player?: GrammarKey;
    onPaySignal?: string;
    onDeclineSignal?: string;

    perform(effect: OneShotEffect) {
        const { ability } = this;
        const player = this.player === undefined ? ability.controller ?? ability.source.controller
            : resolveAbilityGrammar(this.player, ability);
        if (!(player instanceof Player))
            return;

        const signalResult = (decision: ManaPaymentDecision) => {
            const signal = decision === ManaPaymentDecision.Pay ? this.onPaySignal : this.onDeclineSignal;
            if (signal)
                ability.fireSignal(signal);
        };

        const times = this.times === undefined ? 1 : resolveAbilityAmount(this.times, ability);
        if (player.lossReason !== undefined || times === undefined || !Number.isSafeInteger(times)
            || times < 0 || (!times && !this.allowZeroTimes))
            return signalResult(ManaPaymentDecision.Decline);

        // CR 107.3i: X in a resolving spell's text has the value chosen for that spell.
        const x = ability.source instanceof Spell ? ability.source.chosenX : 0;
        const basePayment = this.cost.replaceAll("{X}", `{${x}}`);
        const baseCost = ManaUtility.parseManaString<ManaCost>(basePayment);
        const cost = times === 1 ? baseCost : baseCost.map(amount => amount * times) as ManaCost;

        // 118.3, 118.12, 608.2g: Pay the optional cost during resolution if possible and chosen.
        const hasCardCost = player.battlefield.objects.some(permanent => permanent.abilities.some(ability =>
            ability.def.isManaAbility && ability.activationCardCost && permanent.canActivate(ability, player, true)));
        if (!game.infiniteMana && (hasCardCost || game.decisionMakerFor(player) !== player || game.getManaPaymentActions(player).length
            || GameEvent_CheckManaSpending.forPlayer(player).hasAlternative(cost, player.spendableMana()))) {
            this.choosePaymentSources(effect, player, cost, signalResult);
            return;
        }
        if (!playerActionManager.canAutoPayManaCost(cost, player)) {
            signalResult(ManaPaymentDecision.Decline);
            return;
        }

        const [white, blue, black, red, green, colourless, generic] = cost;
        const costText = times === 1 ? basePayment
            : (`${generic ? `{${generic}}` : ""}${ManaUtility.formatAmount([white, blue, black, red, green, colourless])}` || "{0}");
        const currentGame = game;
        const choice: ManaPaymentChoice = {
            kind: ResolutionChoiceKind.ManaPayment,
            player,
            sourceName: ability.source.name,
            cost: costText,
            submit: (actor, decision) => {
                currentGame.submitResolutionChoice(choice, actor, () => decision === ManaPaymentDecision.Decline
                    || (decision === ManaPaymentDecision.Pay && playerActionManager.canAutoPayManaCost(cost, player)), () => {
                    if (decision === ManaPaymentDecision.Decline) return signalResult(decision);
                    observeResult(playerActionManager.payManaCost(cost, player),
                        paid => signalResult(paid ? ManaPaymentDecision.Pay : ManaPaymentDecision.Decline));
                });
            },
        };
        currentGame.openResolutionChoice(choice);
    }

    private choosePaymentSources(effect: OneShotEffect, player: Player, cost: Readonly<ManaCost>,
        finish: (decision: ManaPaymentDecision) => void) {
        // CR 605.3a, 608.2g: This is a fresh opportunity to activate mana abilities during resolution.
        const next = () => {
            const options: { label: string; valid?(): boolean; select(): void }[] = [
                { label: "Decline payment", select: () => finish(ManaPaymentDecision.Decline) },
            ];
            for (const spend of GameEvent_CheckManaSpending.forPlayer(player).exactPayments(cost, player.spendableMana()))
                options.push({ label: `Pay ${ManaUtility.formatAmount(spend) || "{0}"}`,
                    valid: () => GameEvent_CheckManaSpending.forPlayer(player).isExactPayment(cost, player.spendableMana(), spend),
                    select: () => {
                        player.spendMana(spend);
                        finish(ManaPaymentDecision.Pay);
                    } });
            for (const action of game.getManaPaymentActions(player))
                options.push({ label: action.label, select: () => {
                    const result = playerActionManager.duringManaPayment(player, () => game.takeManaPaymentAction(player, action));
                    observeResult(result, () => effect.continueResolution(next));
                } });
            for (const permanent of player.battlefield.objects) {
                for (const ability of permanent.abilities) {
                    if (!ability.def.isManaAbility || !permanent.canActivate(ability, player, true)) continue;
                    options.push({
                        label: `${permanent.logName} · ${ability.activateString ?? "Activate mana ability"}`,
                        select: () => chooseActivationCardCost(ability, player, costCard => {
                            effect.performImmediate(new GameEvent_ActivateAbility(player, permanent, ability, [],
                                { timing: AbilityActivationTiming.InstructedDuringResolution, costCard }));
                            effect.continueResolution(next);
                        }),
                    });
                }
            }
            if (options.length === 1) return options[0].select();
            const choice: OptionChoice = {
                kind: ResolutionChoiceKind.Option, player, sourceName: this.ability.source.name,
                prompt: "Choose a payment or activate a mana ability.", options: options.map(option => option.label),
                submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                    () => Number.isInteger(index) && !!options[index] && (options[index].valid?.() ?? true),
                    () => options[index].select()),
            };
            game.openResolutionChoice(choice);
        };
        next();
    }
}
