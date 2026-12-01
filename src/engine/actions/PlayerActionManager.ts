import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import { afterSuccess,observeResult,performEach,type ActionResult } from "@engine/ActionResult";
import type { PlayInstruction } from "@engine/CastingCost";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { PlayerActions } from "@engine/actions/index";
import { PlayerAction } from "@engine/actions/PlayerAction";
import type { TargetZone } from "@engine/abilities/parts/AbilityPart_Target";
import { CardObject,GameObject,Permanent,Spell } from "@engine/GameObject";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_ActivateAbility } from "@engine/events";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { GameEvent_StartTargeting } from "@engine/events/GameEvent_StartTargeting";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { ManaColour,ManaCost,ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { Battlefield } from "@engine/Zone";
import { CardType } from "~/defs";

export enum TargetType {
    None = 0,
    Player = 1 << 0,
    Permanent = 1 << 1,
    Spell = 1 << 2,
}
export enum TargetTypeKeys {
    None = "None",
    Player = "Player",
    Permanent = "Permanent",
    Spell = "Spell",
}
export const TargetTypesMap: Record<TargetTypeKeys, TargetType> = {
    [TargetTypeKeys.None]: TargetType.None,
    [TargetTypeKeys.Player]: TargetType.Player,
    [TargetTypeKeys.Permanent]: TargetType.Permanent,
    [TargetTypeKeys.Spell]: TargetType.Spell,
};

export type ActionTarget = GameObject | Player;
export type Targeter = {
    source: CardObject;
    targetType: TargetType;
    zone?: TargetZone;
    count: number;
    originalTargets?: readonly ActionTarget[];
    validateTargets: (targets: ActionTarget[]) => boolean;
    onTargeted: (targets: ActionTarget[], actor?: Player) => void;
    onCancelled?: () => void;
    player?: Player;
    required?: boolean;
    canSelectTarget?: (target: ActionTarget) => boolean;
}

export function getTargetTypeKey(target: ActionTarget): TargetTypeKeys {
    // 110.1 and 112.1: A permanent is on the battlefield and a spell is on the stack.
    if (target instanceof Permanent && target.zone instanceof Battlefield)
        return TargetTypeKeys.Permanent;
    if (target instanceof Spell && target.zone === game.stack)
        return TargetTypeKeys.Spell;
    if (target instanceof Player && game.players.includes(target))
        return TargetTypeKeys.Player;
    return TargetTypeKeys.None;
}

class PlayerActionManager {
    // 605.3a: While autopay taps mana sources, this player may activate mana abilities even during resolution.
    private manaPaymentPlayer?: Player;

    // TODO: Maybe move to UI file
    public cardActionsForUI = new Map<CardObject, PlayerAction[]>();

    constructor() {
        // Perf Warning: This might end up being too intensive, might need to cache
        gameEventManager.onPerformed(GameEventType.All, (event) => {
            if (game?.pendingTargeter?.source.retired && game.pendingTargeter.onCancelled)
                game.pendingTargeter.onCancelled();
            else if (event.isAction)
                this.refreshCardActionsForUI();
        });
    }

    public refreshCardActionsForUI() {
        const player = game.activePlayer();
        this.cardActionsForUI = player && !game.hasPendingPlayerInput
            ? this.getAvailableActions(player)
            : new Map();
    }

    getAvailableActions(actor: Player, ignoreManaAbilities = false): Map<CardObject, PlayerAction[]> {
        const actions = new Map<CardObject, PlayerAction[]>();

        const otherBattlefields = game.players.filter(player => player !== actor).map(player => player.battlefield);
        for (const zone of [actor.hand, actor.battlefield, ...otherBattlefields]) {
            for (const object of zone.objects) {
                const cardActions = this.getCardActions(object, actor, ignoreManaAbilities);

                if (!cardActions.length)
                    continue;

                actions.set(object, cardActions);
            }
        }

        return actions;
    }

    public playerHasActions(actor: Player, ignoreManaAbilities = false) {
        return game.getSpecialActions(actor).length > 0 || this.getAvailableActions(actor, ignoreManaAbilities).size > 0;
    }

    public getCardActions(object: CardObject, actor: Player, ignoreManaAbilities = false): PlayerAction[] {
        const cardActions: PlayerAction[] = [];

        if (!actor || game.hasPendingPlayerInput || actor !== game.activePlayer())
            return [];

        if (object.zone === actor.hand && object.owner === actor) {
            if (object.canPlay() && (object.hasType(CardType.Land) || this.canPayForSpell(object, actor)))
                cardActions.push(new PlayerActions.PlayCard(object));
        }

        if (object instanceof Permanent && object.zone instanceof Battlefield) {
            for (const ability of object.abilities) {
                if (ignoreManaAbilities && ability.def.isManaAbility)
                    continue;

                if (object.canActivate(ability, actor)) {
                    cardActions.push(new PlayerActions.ActivateAbility(object, ability));
                }
            }

            if (object.zone !== actor.battlefield || object.controller !== actor)
                return cardActions;

            if (actor === game.declarationPlayer && game.currentStepIndex === StepIndex.DeclareAttackers
                && CombatManager.defendingPlayer && CombatManager.canAttack(object)) {
                cardActions.push(new PlayerActions.DeclareAttacker(object));
            }

            if (actor === game.declarationPlayer && game.currentStepIndex === StepIndex.DeclareBlockers && CombatManager.canBlockAnyAttackers(object)) {
                cardActions.push(new PlayerActions.DeclareBlocker(object));
            }
        }

        return cardActions;
    }

    public canPayForSpell(object: CardObject, actor: Player, x = 0, instruction?: PlayInstruction, targetCount = 0, reserved?: CardObject) {
        const cost = GameEvent_CheckManaCost.forSpell(object.proposedSpell(instruction), x, targetCount);
        if (instruction && !game.infiniteMana)
            return ManaPaymentSelection.forInstruction(actor, instruction, reserved).canPay(cost);
        return this.canFundManaCost(cost, actor, reserved);
    }

    public canFundManaCost(cost: Readonly<ManaCost>, actor: Player, reserved?: CardObject) {
        return game.infiniteMana || GameEvent_CheckManaSpending.forPlayer(actor).canPay(cost, actor.manaPool)
            || ManaPaymentSelection.forAutoPay(actor, reserved).canPay(cost);
    }

    public canAutoPayManaCost(cost: Readonly<ManaCost>, actor: Player, reservedManaSource?: CardObject) {
        if (game.infiniteMana || GameEvent_CheckManaSpending.forPlayer(actor).canPay(cost, actor.manaPool))
            return true;

        return !!ManaPaymentSelection.forAutoPay(actor, reservedManaSource).findActivations(cost);
    }

    public maxAffordableX(object: CardObject, actor: Player, instruction?: PlayInstruction): number {
        const selection = instruction ? ManaPaymentSelection.forInstruction(actor, instruction) : ManaPaymentSelection.forAutoPay(actor);
        return this.maxAffordableVariablePayment(selection, object.variableManaSymbols, x => GameEvent_CheckManaCost.forSpell(object, x), object.xPaymentColour);
    }

    maxAffordableVariablePayment(selection: ManaPaymentSelection, symbols: number, costForX: (x: number) => ManaCost, colour = ManaColour.Generic) {
        const fixedCost = costForX(0);
        const fixedValue = ManaUtility.getManaValue(fixedCost);
        if (game.infiniteMana)
            return Math.floor((Number.MAX_SAFE_INTEGER - fixedValue) / symbols);
        const { byType, total } = selection.upperManaBound();
        if (total < fixedValue || !selection.spending.canPay(fixedCost, byType))
            return -1;

        let budget = total - fixedValue;
        if (colour !== ManaColour.Generic)
            budget = Math.min(budget, selection.spending.availableAs(byType, colour) - fixedCost[colour]);
        let max = Math.floor(budget / symbols);
        while (max >= 0 && !selection.canPay(costForX(max))) max--;
        return max;
    }

    public payManaCost(cost: Readonly<ManaCost>, actor: Player,
        payOtherCosts?: () => ActionResult, reservedManaSource?: CardObject): ActionResult {
        if (game.infiniteMana)
            return payOtherCosts?.() ?? true;

        const funded = GameEvent_CheckManaSpending.forPlayer(actor).canPay(cost, actor.manaPool) || this.tapManaSources(cost, actor, reservedManaSource);
        return afterSuccess(funded, () => {
            const spend = GameEvent_CheckManaSpending.forPlayer(actor).automaticPayment(cost, actor.manaPool);
            return !!spend && afterSuccess(payOtherCosts?.() ?? true, () => {
                spend.forEach((n, i) => { actor.manaPool[i] -= n; });
                return true;
            });
        });
    }

    paySelectedMana(player: Player, cost: ManaCost, payment: SelectedManaPayment, payOtherCosts: () => ActionResult): ActionResult {
        const fund = () => this.activateManaSources(player, payment.activations);
        let special: ActionResult = true;
        if (payment.special) {
            const { action, count } = payment.special;
            for (let i = 0; i < count; i++)
                special = afterSuccess(special, () => this.duringManaPayment(player, () => game.takeManaPaymentAction(player, action)));
        }
        return afterSuccess(afterSuccess(special, fund), () =>
            GameEvent_CheckManaSpending.forPlayer(player).isExactPayment(cost, player.manaPool, payment.spend) && afterSuccess(this.duringManaPayment(player, payOtherCosts), () => {
                payment.spend.forEach((n, i) => { player.manaPool[i] -= n; });
                return true;
            }));
    }

    duringManaPayment<T>(player: Player, pay: () => T): T {
        const previous = this.manaPaymentPlayer;
        this.manaPaymentPlayer = player;
        try { return pay(); }
        finally { this.manaPaymentPlayer = previous; }
    }

    public isPayingManaCost(actor: Player): boolean {
        return this.manaPaymentPlayer === actor;
    }

    public autoPay(object: CardObject, actor: Player) {
        observeResult(this.tapManaSources(GameEvent_CheckManaCost.forSpell(object), actor), paid => {
            if (!paid) throw new Error(`Failed to auto pay for card ${object.def.name}`);
        });
    }

    private tapManaSources(cost: Readonly<ManaCost>, player: Player, reserved?: CardObject) {
        const activations = ManaPaymentSelection.forAutoPay(player, reserved).findActivations(cost);
        return !!activations && this.activateManaSources(player, activations);
    }

    private activateManaSources(player: Player, activations: SelectedManaPayment["activations"]) {
        return performEach(activations, ({ permanent, ability, spend, adds }) => this.duringManaPayment(player, () => gameEventManager.performForPayment(
            new GameEvent_ActivateAbility(player, permanent, ability, [], { spend, expectedMana: adds }))));
    }

    public startTargeting(source: CardObject, targetTypes: readonly TargetTypeKeys[], count: number,
                   validateTargets: (targets: ActionTarget[]) => boolean,
                   onTargeted: (targets: ActionTarget[]) => void, zone?: TargetZone,
                   options?: Pick<Targeter, "player" | "required" | "canSelectTarget" | "originalTargets">) {
        if (game.hasPendingPlayerInput)
            return;

        const targetType = targetTypes.reduce((a, b) => a | TargetTypesMap[b], TargetType.None);

        const targeter: Targeter = {
            ...options,
            source,
            targetType,
            zone,
            count,
            validateTargets,
            onTargeted: (targets, actor = game.decisionMakerFor(options?.player)) => {
                if (game.pendingTargeter !== targeter || actor !== game.decisionMakerFor(options?.player) || !validateTargets(targets))
                    return;

                game.pendingTargeter = null;
                this.refreshCardActionsForUI();
                onTargeted(targets);
                game.checkState();
            },
            onCancelled: options?.required ? undefined : () => {
                if (game.pendingTargeter !== targeter)
                    return;

                game.pendingTargeter = null;
                this.refreshCardActionsForUI();
                game.checkState();
            },
        };

        game.pendingTargeter = targeter;
        gameEventManager.addEvent(new GameEvent_StartTargeting(targeter));
    }
}

const playerActionManager = new PlayerActionManager();
export default playerActionManager;

