import { Ability } from "@engine/abilities";
import { chooseActivationCardCost } from "@engine/abilities/activationCardChoice";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { PlayerAction } from "@engine/actions/PlayerAction";
import { game } from "@engine/Game";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import { type ManaSpendChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import playerActionManager,{ type ActionTarget } from "@engine/actions/PlayerActionManager";
import { type CardObject,Permanent } from "@engine/GameObject";
import { GameEvent_ActivateAbility } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Player from "@engine/Player";

export class PlayerAction_ActivateAbility extends PlayerAction<Permanent> {
    ability: Ability;

    constructor(permanent: Permanent, ability: Ability) {
        super(permanent, ability.def.priorityPhases);

        this.ability = ability;
    }

    label() {
        return this.ability.activateString;
    }

    perform(player: Player) {
        if (!player || !this.object.canActivate(this.ability, player))
            return;

        const modes = this.ability.activationModes;
        if (!modes) return this.chooseX(player, this.ability);

        // 602.2b, 601.2b: A modal ability's mode is announced before targets and costs.
        game.requestModeChoice({
            player, sourceName: this.object.name,
            options: modes.map(ability => ({ text: ability.getRulesText(), enabled: ability.canActivate(undefined, player) })),
        }, mode => this.chooseX(player, modes[mode], mode),
        mode => modes[mode].canActivate(undefined, player));
    }

    private chooseX(player: Player, ability: Ability, mode?: number) {
        const symbols = ability.variableManaSymbols;
        if (!symbols) return this.chooseTargets(player, ability, mode, 0);
        const selection = ability.activationPaymentSelection(player);
        const cost = (x: number) => ability.activationManaCost(undefined, x);
        const max = Math.min(playerActionManager.maxAffordableVariablePayment(selection, symbols, cost),
            ability.targeter?.maxTargetsForChosenX ?? Infinity, ability.maximumX);
        const min = ability.minimumX;
        if (min === max && Number.isFinite(ability.maximumX)) return this.chooseManaTypes(player, ability, mode, min);
        if (max >= min)
            game.requestNumberChoice({ kind: ResolutionChoiceKind.X, player, sourceName: this.object.name, min, max },
                x => this.chooseManaTypes(player, ability, mode, x), x => game.infiniteMana || selection.canPay(cost(x)));
    }

    private chooseManaTypes(player: Player, ability: Ability, mode: number | undefined, x: number) {
        if (!ability.manaSpentOnXKey) return this.chooseTargets(player, ability, mode, x);
        const total = Math.min(x * ability.variableManaSymbols, ability.activationManaCost(undefined, x)[6]);
        if (!total) return this.chooseTargets(player, ability, mode, x, [0, 0, 0, 0, 0, 0]);
        const selection = ability.activationPaymentSelection(player);
        const choice: ManaSpendChoice = {
            kind: ResolutionChoiceKind.ManaSpend, player, sourceName: this.object.name, total,
            canPay: spend => ManaUtility.isAmount(spend) && ManaUtility.asGeneric(spend) === total
                && (game.infiniteMana || selection.canPay(ability.activationManaCost(undefined, x, spend))),
            submit: (actor, spend) => game.submitResolutionChoice(choice, actor,
                () => spend === null || choice.canPay(spend),
                () => { if (spend) this.chooseTargets(player, ability, mode, x, spend); }),
        };
        game.openResolutionChoice(choice);
    }

    private chooseTargets(player: Player, ability: Ability, mode: number | undefined, chosenX: number, spentOnX?: ManaAmount) {
        const pay = (targets: readonly ActionTarget[], costCard?: CardObject) => {
            const commit = (payment?: SelectedManaPayment) => gameEventManager.addEvent(
                new GameEvent_ActivateAbility(player, this.object, this.ability, targets, { payment, chosenX, spentOnX, mode, costCard }));
            const cost = ability.activationManaCost(undefined, chosenX, spentOnX);
            const reserved = ability.tapsSource ? this.object : undefined;
            if (spentOnX && !playerActionManager.canAutoPayManaCost(cost, player, reserved))
                ability.activationPaymentSelection(player).choose(cost, this.object.name, commit);
            else ManaPaymentSelection.offerForAutoPay(player, cost, this.object.name, commit, reserved);
        };
        const chooseCost = (targets: readonly ActionTarget[] = []) => chooseActivationCardCost(ability, player, card => pay(targets, card), true);
        // 602.2b and 601.2c: Choose targets before paying activation costs.
        if (ability.targeter) ability.targeter.chooseTargets(player, chooseCost, { x: chosenX });
        else chooseCost();
    }
}
