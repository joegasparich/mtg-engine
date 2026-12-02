import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import { afterSuccess,observeResult,performEach,type ActionResult } from "@engine/ActionResult";
import type { PlayInstruction } from "@engine/CastingCost";
import { ManaPaymentSelection,type RequiredManaSpend,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { PlayerActions } from "@engine/actions/index";
import { PlayerAction } from "@engine/actions/PlayerAction";
import type { TargetZone } from "@engine/abilities/parts/AbilityPart_Target";
import { CardObject,GameObject,Permanent,Spell,StackAbility,TriggeredStackAbility } from "@engine/GameObject";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_ActivateAbility } from "@engine/events";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { GameEvent_StartTargeting } from "@engine/events/GameEvent_StartTargeting";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { type ManaAmount,ManaColour,type ManaPaymentCost,ManaUtility } from "@engine/mana";
import Player,{ AutoPassMode } from "@engine/Player";
import { PhaseIndex,Step,StepIndex } from "@engine/Step";
import { Battlefield } from "@engine/Zone";
import { CardType,PriorityCategory,type PriorityPhases } from "~/defs";

export enum TargetType {
    None = 0,
    Player = 1 << 0,
    Permanent = 1 << 1,
    Spell = 1 << 2,
    ActivatedAbility = 1 << 3,
}
export enum TargetTypeKeys {
    None = "None",
    Player = "Player",
    Permanent = "Permanent",
    Spell = "Spell",
    ActivatedAbility = "ActivatedAbility",
}
export const TargetTypesMap: Record<TargetTypeKeys, TargetType> = {
    [TargetTypeKeys.None]: TargetType.None,
    [TargetTypeKeys.Player]: TargetType.Player,
    [TargetTypeKeys.Permanent]: TargetType.Permanent,
    [TargetTypeKeys.Spell]: TargetType.Spell,
    [TargetTypeKeys.ActivatedAbility]: TargetType.ActivatedAbility,
};

export type ActionTarget = GameObject | Player;
export type Targeter = {
    source: CardObject;
    effect?: string;
    targetType: TargetType;
    zone?: TargetZone;
    count: number;
    originalTargets?: readonly ActionTarget[];
    validateTargets: (targets: ActionTarget[]) => boolean;
    onTargeted: (targets: ActionTarget[], actor?: Player) => void;
    onCancelled?: () => void;
    player: Player;
    required?: boolean;
    candidates: () => Iterable<ActionTarget>;
    canSelectTarget: (target: ActionTarget) => boolean;
}

export function getTargetTypeKey(target: ActionTarget): TargetTypeKeys {
    // 110.1 and 112.1: A permanent is on the battlefield and a spell is on the stack.
    if (target instanceof Permanent && target.zone instanceof Battlefield)
        return TargetTypeKeys.Permanent;
    if (target instanceof Spell && target.zone === game.stack)
        return TargetTypeKeys.Spell;
    if (target instanceof StackAbility && !(target instanceof TriggeredStackAbility) && target.zone === game.stack)
        return TargetTypeKeys.ActivatedAbility;
    if (target instanceof Player && game.remainingPlayers.includes(target))
        return TargetTypeKeys.Player;
    return TargetTypeKeys.None;
}

export function targetCandidates(request: Targeter): ActionTarget[] {
    const eligible = [...request.candidates()].filter(request.canSelectTarget);
    // CR 707.10c: An inherited target can stay even after it becomes illegal.
    return [...new Set([...eligible, ...request.originalTargets ?? []])];
}

type FundingActivation = { readonly source: Permanent; readonly payment: symbol };

class PlayerActionManager {
    // 605.3a: While autopay taps mana sources, this player may activate mana abilities even during resolution.
    private manaPayment?: { player: Player; activation?: FundingActivation };

    constructor() {
        gameEventManager.onPerformed(GameEventType.All, () => {
            if (game?.pendingTargeter?.source.retired) game.pendingTargeter.onCancelled?.();
        });
    }

    getAvailableActions(actor: Player, ignoreManaAbilities = false): Map<CardObject, PlayerAction[]> {
        return gameEventManager.effects.layers.withSnapshot(() => {
            const actions = new Map<CardObject, PlayerAction[]>();

            const otherBattlefields = game.players.filter(player => player !== actor).map(player => player.battlefield);
            for (const zone of [actor.hand, game.commander?.zone, actor.battlefield, ...otherBattlefields]) {
                if (!zone) continue;
                for (const object of zone.objects) {
                    const cardActions = this.getCardActions(object, actor, ignoreManaAbilities);

                    if (!cardActions.length)
                        continue;

                    actions.set(object, cardActions);
                }
            }

            return actions;
        });
    }

    public playerHasActions(actor: Player, ignoreManaAbilities = false) {
        return game.getSpecialActions(actor).length > 0 || this.getAvailableActions(actor, ignoreManaAbilities).size > 0;
    }

    shouldAutoPassPriority(player: Player) {
        if (player.autoPassMode === AutoPassMode.All) return true;
        if (player.autoPassMode === AutoPassMode.None) return !this.playerHasActions(player, true);

        const phase = Step.phaseIndex(game.currentStepIndex);
        const removalTarget = (target: ActionTarget) =>
            !(target instanceof Permanent && target.controller === player && target.hasType(CardType.Creature));
        const holds = (tags: PriorityPhases | undefined, hasRemovalTarget: () => boolean) => {
            if (tags === PriorityCategory.All) return true;
            if (tags === PriorityCategory.Removal) return hasRemovalTarget();
            return tags?.some(tag => PhaseIndex[tag] === phase);
        };
        for (const { ability } of game.getSpecialActions(player))
            if (holds(ability.def.priorityPhases, () => ability.targeter?.hasLegalTargetMatching(removalTarget) ?? true)) return false;

        for (const actions of this.getAvailableActions(player, true).values()) {
            if (actions.some(action => holds(action.priorityPhases, () => {
                if (action instanceof PlayerActions.ActivateAbility)
                    return action.ability.targeter?.hasLegalTargetMatching(removalTarget) ?? true;
                const card = action.object;
                const hasTarget = (mode?: number) => card.getSpellTargeter(mode)?.hasLegalTargetMatching(removalTarget) ?? true;
                return card.def.spellModes
                    ? card.def.spellModes.some((_, mode) => card.canChooseSpellMode(mode) && hasTarget(mode))
                    : hasTarget();
            }))) return false;
        }
        return true;
    }

    public getCardActions(object: CardObject, actor: Player, ignoreManaAbilities = false): PlayerAction[] {
        const cardActions: PlayerAction[] = [];

        if (!actor || game.hasPendingPlayerInput || actor !== game.activePlayer())
            return [];

        if (object.canPlayFrom(actor)) {
            if (object.canPlay() && (object.hasType(CardType.Land) || this.canPayForSpell(object, actor)
                || (object.variableManaSymbols && this.maxAffordableX(object, actor) >= 0)))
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
                && CombatManager.canSelectAttacker(object)) {
                cardActions.push(new PlayerActions.DeclareAttacker(object));
            }

            if (actor === game.declarationPlayer && game.currentStepIndex === StepIndex.DeclareBlockers
                && CombatManager.canSelectBlocker(object)) {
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

    public canFundManaCost(cost: ManaPaymentCost, actor: Player, reserved?: CardObject) {
        return game.infiniteMana || GameEvent_CheckManaSpending.forPlayer(actor).canPay(cost, actor.spendableMana(cost.spell))
            || ManaPaymentSelection.forAutoPay(actor, reserved).canPay(cost);
    }

    public canAutoPayManaCost(cost: ManaPaymentCost, actor: Player, reservedManaSource?: CardObject) {
        if (game.infiniteMana || GameEvent_CheckManaSpending.forPlayer(actor).canPay(cost, actor.spendableMana(cost.spell)))
            return true;

        return ManaPaymentSelection.forAutoPay(actor, reservedManaSource).canPayWithSources(cost);
    }

    public maxAffordableX(object: CardObject, actor: Player, instruction?: PlayInstruction): number {
        const selection = instruction ? ManaPaymentSelection.forInstruction(actor, instruction) : ManaPaymentSelection.forAutoPay(actor);
        return this.maxAffordableVariablePayment(selection, object.variableManaSymbols, x => GameEvent_CheckManaCost.forSpell(object, x), object.xPaymentColour);
    }

    maxAffordableVariablePayment(selection: ManaPaymentSelection, symbols: number, costForX: (x: number) => ManaPaymentCost, colour = ManaColour.Generic) {
        const fixedCost = costForX(0);
        const fixedValue = ManaUtility.getManaValue(fixedCost);
        if (game.infiniteMana)
            return Math.floor((Number.MAX_SAFE_INTEGER - fixedValue) / symbols);
        const { byType, total } = selection.upperManaBound(fixedCost);
        if (total < fixedValue || !selection.spending.canPay(fixedCost, byType))
            return -1;

        let budget = total - fixedValue;
        if (colour !== ManaColour.Generic)
            budget = Math.min(budget, selection.spending.availableAs(byType, colour, fixedCost) - fixedCost[colour]);
        let max = Math.floor(budget / symbols);
        // CR 601.2f, 602.2b: A reduction can make a higher X affordable after the cost is determined.
        while (max < Number.MAX_SAFE_INTEGER) {
            const next = costForX(max + 1);
            if (ManaUtility.getManaValue(next) > total || !selection.spending.canPay(next, byType)) break;
            max++;
        }
        while (max >= 0 && !selection.canPay(costForX(max))) max--;
        return max;
    }

    public payManaCost(cost: ManaPaymentCost, actor: Player,
        payOtherCosts?: () => ActionResult, reservedManaSource?: CardObject, onSpent?: (spend: ManaAmount) => void): ActionResult {
        if (game.infiniteMana)
            return payOtherCosts?.() ?? true;

        const funded = GameEvent_CheckManaSpending.forPlayer(actor).canPay(cost, actor.spendableMana(cost.spell))
            || this.tapManaSources(cost, actor, reservedManaSource);
        return afterSuccess(funded, () => {
            const spend = GameEvent_CheckManaSpending.forPlayer(actor).automaticPayment(cost, actor.spendableMana(cost.spell));
            return !!spend && afterSuccess(payOtherCosts?.() ?? true, () => {
                actor.spendMana(spend, cost.spell);
                onSpent?.(spend);
                return true;
            });
        });
    }

    paySelectedMana(player: Player, cost: ManaPaymentCost, payment: SelectedManaPayment, payOtherCosts: () => ActionResult,
        requiredSpend?: RequiredManaSpend): ActionResult {
        const fund = () => this.activateManaSources(player, payment.activations);
        let special: ActionResult = true;
        if (payment.special) {
            const { action, count } = payment.special;
            for (let i = 0; i < count; i++)
                special = afterSuccess(special, () => this.duringManaPayment(player, () => game.takeManaPaymentAction(player, action)));
        }
        return afterSuccess(afterSuccess(special, fund), () =>
            GameEvent_CheckManaSpending.forPlayer(player).isExactPayment(cost, player.spendableMana(cost.spell), payment.spend)
            && (!requiredSpend || player.unrestrictedMana().every((amount, type) => amount >= requiredSpend.unrestricted[type]))
            && afterSuccess(this.duringManaPayment(player, payOtherCosts), () => {
                player.spendMana(payment.spend, cost.spell, requiredSpend);
                return true;
            }));
    }

    duringManaPayment<T>(player: Player, pay: () => T, activation?: FundingActivation): T {
        const previous = this.manaPayment;
        if (previous?.player === player && !activation) return pay();
        this.manaPayment = { player, activation };
        try { return pay(); }
        finally { this.manaPayment = previous; }
    }

    public isPayingManaCost(actor: Player): boolean {
        return this.manaPayment?.player === actor;
    }

    manaPaymentFor(source: CardObject) {
        const activation = this.manaPayment?.activation;
        if (activation && activation.source === source) return activation.payment;
    }

    public autoPay(object: CardObject, actor: Player) {
        observeResult(this.tapManaSources(GameEvent_CheckManaCost.forSpell(object), actor), paid => {
            if (!paid) throw new Error(`Failed to auto pay for card ${object.def.name}`);
        });
    }

    private tapManaSources(cost: ManaPaymentCost, player: Player, reserved?: CardObject) {
        const activations = ManaPaymentSelection.forAutoPay(player, reserved).findActivations(cost);
        return !!activations && this.activateManaSources(player, activations);
    }

    private activateManaSources(player: Player, activations: SelectedManaPayment["activations"]) {
        const payment = Symbol("mana payment");
        return performEach(activations, ({ permanent, ability, spend, adds }) => {
            const event = new GameEvent_ActivateAbility(player, permanent, ability, [], { spend, expectedMana: adds });
            return this.duringManaPayment(player, () => gameEventManager.performForPayment(event), { source: permanent, payment });
        });
    }

    public startTargeting(source: CardObject, targetTypes: readonly TargetTypeKeys[], count: number,
                   validateTargets: (targets: ActionTarget[]) => boolean,
                   onTargeted: (targets: ActionTarget[]) => void, zone: TargetZone | undefined,
                   options: Pick<Targeter, "player" | "candidates" | "required" | "canSelectTarget" | "originalTargets" | "effect">) {
        if (game.hasPendingPlayerInput)
            return;

        const targetType = targetTypes.reduce((a, b) => a | TargetTypesMap[b], TargetType.None);

        const { player } = options;
        const targeter: Targeter = {
            ...options, player,
            source,
            targetType,
            zone,
            count,
            validateTargets,
            onTargeted: (targets, actor = game.decisionMakerFor(player)) => {
                if (game.pendingTargeter !== targeter || actor !== game.decisionMakerFor(player) || !validateTargets(targets))
                    return;

                game.pendingTargeter = null;
                onTargeted(targets);
                game.checkState();
            },
            onCancelled: options.required ? undefined : () => {
                if (game.pendingTargeter !== targeter)
                    return;

                game.pendingTargeter = null;
                game.checkState();
            },
        };

        game.pendingTargeter = targeter;
        gameEventManager.addEvent(new GameEvent_StartTargeting(targeter));
    }
}

const playerActionManager = new PlayerActionManager();
export default playerActionManager;

