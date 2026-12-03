import { PlayerAction_ActivateAbility,PlayerAction_DeclareAttacker,PlayerAction_DeclareBlocker,PlayerAction_PlayCard } from "@engine/actions";
import playerActionManager,{ targetCandidates,type Targeter } from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_Advance } from "@engine/events/GameEvent_Step";
import gameEventManager from "@engine/events/GameEventManager";
import {
    CardChoicePresentation,CardChoiceVisibility,ManaPaymentDecision,OptionalDecision,ResolutionChoiceKind,
    type CardResolutionChoice,type ResolutionChoice,
} from "@engine/events/GameEvent_ResolutionChoice";
import type Game from "@engine/Game";
import { game as liveGame } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import { canSeeCard,observeCard,subject,targetName } from "@engine/PlayerObservation";
import { StepIndex } from "@engine/Step";
import { ManaUtility } from "@engine/mana";
import { colourNames } from "~/defs";

export enum DecisionKind {
    Actions = "actions", Targets = "targets", Cards = "cards", Options = "options",
    Number = "number", ManaSpend = "manaSpend", DamageAllocation = "damageAllocation", CombatDamage = "combatDamage",
}

export enum ActionKind {
    Play = "play", Activate = "activate", Special = "special", Pass = "pass", Advance = "advance",
    Attack = "attack", Block = "block", Withdraw = "withdraw", Confirm = "confirm",
}

type ActionOption = {
    kind: ActionKind;
    label: string;
    source?: number;
    target?: number;
    select(): void;
};

// CR 508.1, 509.1: Validate a complete declaration before committing any of its edits.
function canConfirmCombatEdits(game: Game, actor: Player, options: readonly ActionOption[], indices: readonly number[]) {
    if (!indices.length || new Set(indices).size !== indices.length) return false;
    const creatures = new Map(actor.battlefield.objects.map(creature => [creature.id, creature]));
    if (game.currentStepIndex === StepIndex.DeclareAttackers) {
        const attacks = new Map(CombatManager.attackingCreatures);
        for (const index of indices) {
            const option = options[index];
            if (option?.kind !== ActionKind.Attack) return false;
            const creature = creatures.get(option.source);
            if (!creature || attacks.has(creature)) return false;
            attacks.set(creature, game.players[option.target]);
        }
        return CombatManager.canConfirmAttackers(attacks);
    }
    if (game.currentStepIndex !== StepIndex.DeclareBlockers) return false;

    const attackers = new Map([...CombatManager.attackingCreatures.keys()].map(attacker => [attacker.id, attacker]));
    const blocks = new Map(CombatManager.blockingCreatures);
    const edited = new Set<Permanent>();
    for (const index of indices) {
        const option = options[index];
        if (option?.kind !== ActionKind.Block) return false;
        const blocker = creatures.get(option.source);
        const attacker = attackers.get(option.target);
        if (!blocker || !attacker) return false;
        const limit = CombatManager.blockLimit(blocker);
        const assigned = new Set(limit === 1 && !edited.has(blocker) ? undefined : blocks.get(blocker));
        if (assigned.size >= limit || assigned.has(attacker)) return false;
        assigned.add(attacker);
        blocks.set(blocker, assigned);
        edited.add(blocker);
    }
    return CombatManager.canConfirmBlocks(blocks);
}

function actionDecision(game: Game, chooser: Player) {
    const revision = gameEventManager.revision;
    const actor = game.activePlayer();
    const current = () => game === liveGame && gameEventManager.revision === revision
        && game.decisionPlayer === chooser && !game.hasPendingPlayerInput && game.activePlayer() === actor;
    const options: ActionOption[] = [];
    const add = (kind: ActionKind, label: string, perform: () => void, source?: number, target?: number) => {
        options.push({ kind, label, source, target, select: perform });
    };
    const advance = () => gameEventManager.addEvent(new GameEvent_Advance(actor));
    if (!actor) add(ActionKind.Advance, "Next step", advance);
    else if (!game.declarationPlayer) add(ActionKind.Pass, "Pass priority", advance);
    else if (game.currentStep().canConfirm()) add(ActionKind.Confirm, "Confirm declaration", advance);

    if (actor) {
        for (const action of game.getSpecialActions(actor))
            add(ActionKind.Special, action.label, () => game.takeSpecialAction(actor, action), action.ability.source.id);
        for (const [card, actions] of playerActionManager.getAvailableActions(actor)) {
            for (const action of actions) {
                if (action instanceof PlayerAction_PlayCard || action instanceof PlayerAction_ActivateAbility) {
                    add(action instanceof PlayerAction_PlayCard ? ActionKind.Play : ActionKind.Activate,
                        action.label() ?? card.displayName, () => action.perform(actor), card.id);
                } else if (action instanceof PlayerAction_DeclareAttacker && !CombatManager.attackingCreatures.has(action.object)) {
                    for (const defender of CombatManager.potentialAttackTargetsFor(action.object))
                        add(ActionKind.Attack, `${action.label()} against ${defender.name}`,
                            () => action.perform(actor, [defender]), card.id, defender.id);
                } else if (action instanceof PlayerAction_DeclareBlocker) {
                    const assigned = CombatManager.blockingCreatures.get(action.object);
                    const limit = CombatManager.blockLimit(action.object);
                    for (const target of action.targets) {
                        if (!(target instanceof Permanent) || assigned?.has(target) || (limit > 1 && assigned?.size >= limit)) continue;
                        add(ActionKind.Block, `Block ${target.displayName} with ${card.displayName}`,
                            () => action.perform(actor, [target]), card.id, target.id);
                    }
                }
            }
        }
    }

    const attacking = game.declarationPlayer && game.currentStepIndex === StepIndex.DeclareAttackers;
    if (game.declarationPlayer) {
        const assigned = attacking ? CombatManager.attackingCreatures.keys() : CombatManager.blockingCreatures.keys();
        for (const card of assigned) {
            if (card.controller !== actor) continue;
            const action = attacking ? new PlayerAction_DeclareAttacker(card) : new PlayerAction_DeclareBlocker(card);
            add(ActionKind.Withdraw, `Withdraw ${card.displayName}`, () => action.withdraw(actor), card.id);
        }
    }

    const attackers = [...CombatManager.attackingCreatures.keys()];
    const byId = new Map(attackers.map(card => [card.id, card]));
    const groups = (ids: readonly (readonly number[])[]) => ids.map(band => band.map(id => byId.get(id)));
    const bands = attacking && attackers.some(card => CombatManager.canSetAttackingBands(actor, [[card]])) ? {
        candidates: attackers.map(card => card.id),
        canSubmit: (ids: readonly (readonly number[])[]) => current() && CombatManager.canSetAttackingBands(actor, groups(ids)),
        submit: (ids: readonly (readonly number[])[]) => {
            CombatManager.setAttackingBands(actor, groups(ids));
        },
    } : undefined;
    return {
        view: { kind: DecisionKind.Actions as const, chooser: chooser.id, bandCandidates: bands?.candidates,
            options: options.map(({ kind, label, source, target }) => ({ kind, label, source, target })) },
        command(answer: unknown) {
            if (!current()) return;
            if (typeof answer === "number" && Number.isSafeInteger(answer)) return options[answer]?.select;
            if (!answer || typeof answer !== "object") return;
            if ("combat" in answer && actor && game.declarationPlayer === actor && numbers(answer.combat)
                && canConfirmCombatEdits(game, actor, options, answer.combat)) {
                const edits = answer.combat.map(index => options[index].select);
                return () => {
                    edits.forEach(select => select());
                    advance();
                };
            }
            if ("bands" in answer && bands && Array.isArray(answer.bands) && answer.bands.every(numbers) && bands.canSubmit(answer.bands)) {
                const ids = answer.bands;
                return () => bands.submit(ids);
            }
        },
    };
}

function numbers(answer: unknown): answer is number[] {
    return Array.isArray(answer) && Array.from(answer).every(Number.isSafeInteger);
}

function arrayDecision<T>(view: T, valid: (answer: number[]) => boolean, submit: (answer: number[]) => void, cancel?: () => void) {
    return { view: { ...view, cancellable: !!cancel }, command(answer: unknown) {
        if (answer === null) return cancel;
        if (numbers(answer) && valid(answer)) return () => submit(answer);
    } };
}

function targetDecision(game: Game, request: Targeter, chooser: Player) {
    const candidates = targetCandidates(request);
    const resolve = (indices: readonly number[]) => indices.map(i => candidates[i]);
    const canSubmit = (indices: readonly number[]) => indices.length === request.count && indices.every(i => !!candidates[i])
        && request.validateTargets(resolve(indices));
    return arrayDecision({
        kind: DecisionKind.Targets as const, chooser: chooser.id, player: request.player.id, source: request.source.id,
        sourceName: request.source.displayName, count: request.count, targetType: request.targetType, zone: request.zone,
        required: request.required,
        effect: canSeeCard(game, chooser, request.source) ? request.effect : undefined,
        options: candidates.map(target => ({ ...subject(target), label: targetName(target) })),
        originalTargets: request.originalTargets?.map(target => candidates.indexOf(target)),
    }, canSubmit, indices => request.onTargeted(resolve(indices), chooser), request.onCancelled);
}

function cardDecision(game: Game, choice: CardResolutionChoice, chooser: Player) {
    const options = choice.options.map(card => {
        const customName = choice.presentation === CardChoicePresentation.SingleCardList && choice.optionName?.(card);
        const observed = observeCard(game, chooser, card);
        return {
            owner: card.owner.id, zone: card.zone?.kind, label: customName || observed?.name || "Hidden card",
            card: observed,
        };
    });
    return arrayDecision({
        kind: DecisionKind.Cards as const, choiceKind: choice.kind, chooser: chooser.id, player: choice.player.id,
        sourceName: choice.sourceName, prompt: choice.prompt, presentation: choice.presentation, visibility: choice.visibility,
        lookAtOptions: choice.lookAtOptions,
        source: choice.presentation === CardChoicePresentation.ChaosOrbThrow ? choice.source.id : undefined,
        options, min: choice.minCount ?? choice.count, max: choice.count,
        earlierChoices: choice.visibility === CardChoiceVisibility.Public ? choice.earlierChoices.map(row =>
            ({ player: row.player.id, cards: row.cards.map(card => card.id), label: row.label })) : undefined,
    }, indices => indices.every(i => !!options[i]) && choice.canChoose(indices.map(i => choice.options[i])),
        indices => choice.submit(chooser, indices.map(i => choice.options[i])), choice.cancel && (() => choice.cancel(chooser)));
}

function resolutionDecision(game: Game, choice: ResolutionChoice, chooser: Player) {
    const base = { chooser: chooser.id, player: choice.player.id, choiceKind: choice.kind, sourceName: choice.sourceName };
    const options = (labels: readonly string[], select: (index: number) => void, cancel?: () => void) => ({
        view: { ...base, kind: DecisionKind.Options as const, prompt: "prompt" in choice ? choice.prompt : undefined,
            options: [...labels], cancellable: !!cancel },
        command(answer: unknown) {
            if (answer === null) return cancel;
            if (typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer < labels.length)
                return () => select(answer);
        },
    });
    switch (choice.kind) {
        case ResolutionChoiceKind.Card: return cardDecision(game, choice, chooser);
        case ResolutionChoiceKind.ManaAbility:
        case ResolutionChoiceKind.Option:
        case ResolutionChoiceKind.ReplacementOrder:
            return options(choice.options, i => choice.submit(chooser, i));
        case ResolutionChoiceKind.Colour:
            return options(choice.options.map(colour => colourNames[colour]), i => choice.submit(chooser, choice.options[i]));
        case ResolutionChoiceKind.BasicLandType:
            return options(choice.options, i => choice.submit(chooser, choice.options[i]));
        case ResolutionChoiceKind.Optional:
            return options([choice.declineLabel, choice.acceptLabel], i => choice.submit(chooser, [OptionalDecision.Decline, OptionalDecision.Accept][i]));
        case ResolutionChoiceKind.ManaPayment:
            return options([`Pay ${choice.cost}`, "Decline"], i => choice.submit(chooser, [ManaPaymentDecision.Pay, ManaPaymentDecision.Decline][i]));
        case ResolutionChoiceKind.Mode: {
            const modes = choice.options.map((mode, index) => ({ ...mode, index })).filter(mode => mode.enabled);
            return options(modes.map(mode => mode.text), i => choice.submit(chooser, modes[i].index),
                choice.required ? undefined : () => choice.submit(chooser, null));
        }
        case ResolutionChoiceKind.X:
        case ResolutionChoiceKind.CounterCount:
        case ResolutionChoiceKind.TargetCount:
        case ResolutionChoiceKind.ManaAmountPayment: {
            const prompt = (choice.kind !== ResolutionChoiceKind.ManaAmountPayment && choice.prompt) || ResolutionChoiceKind[choice.kind];
            const cancellable = choice.kind !== ResolutionChoiceKind.ManaAmountPayment && !choice.required;
            const min = choice.kind === ResolutionChoiceKind.ManaAmountPayment ? 0 : choice.min ?? 0;
            return { view: { ...base, kind: DecisionKind.Number as const, prompt, min, max: choice.max, cancellable },
                command(answer: unknown) {
                    if (answer === null && cancellable) return () => choice.submit(chooser, null);
                    if (typeof answer === "number" && choice.canChoose(answer)) return () => choice.submit(chooser, answer);
                } };
        }
        case ResolutionChoiceKind.ManaSpend:
            return arrayDecision({ ...base, kind: DecisionKind.ManaSpend as const, total: choice.total },
                spend => ManaUtility.isAmount(spend) && choice.canPay(spend),
                spend => { if (ManaUtility.isAmount(spend)) choice.submit(chooser, spend); }, () => choice.submit(chooser, null));
        case ResolutionChoiceKind.DamagePreventionAllocation:
            return arrayDecision({ ...base, kind: DecisionKind.DamageAllocation as const, total: choice.total, action: choice.action,
                hits: choice.hits.map(hit => ({ source: hit.source.id, sourceName: hit.source.displayName,
                    recipient: subject(hit.recipient), recipientName: hit.recipientName, max: hit.amount })) },
                choice.canAssign, amounts => choice.submit(chooser, amounts));
        default: return choice satisfies never;
    }
}

export function playerDecision(game: Game, chooser: Player, choice: ResolutionChoice) {
    if (choice) return resolutionDecision(game, choice, chooser);
    if (game.pendingTargeter) return targetDecision(game, game.pendingTargeter, chooser);
    const damage = game.pendingCombatDamageChoice;
    if (damage) return arrayDecision({ kind: DecisionKind.CombatDamage as const, chooser: chooser.id, source: damage.source.id,
        recipients: damage.recipients.map(subject), total: damage.total, reassign: damage.reassign },
        damage.canAssign, amounts => damage.submit(chooser, amounts));
    return actionDecision(game, chooser);
}

export type DecisionAnswer = number | readonly number[] | { bands: readonly (readonly number[])[] } | { combat: readonly number[] } | null;
export type PlayerDecision = ReturnType<typeof playerDecision>["view"] & { id: number };
