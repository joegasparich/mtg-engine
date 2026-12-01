import { afterSuccess } from "@engine/ActionResult";
import { chooseOpeningHands,openingHandSize } from "@engine/mulligans";
import type { Ability } from "@engine/abilities";
import playerActionManager,{ Targeter } from "@engine/actions/PlayerActionManager";
import { GameEvent_CeaseToExist,shouldCeaseToExist } from "@engine/events/GameEvent_CeaseToExist";
import { CombatManager } from "@engine/CombatManager";
import { DamageAllocationAction } from "@engine/effects/DamagePrevention";
import { GameEvent_BeginTurn,GameEvent_CheckStep,GameEvent_DrawCards,GameEvent_PriorityChanged,GameEvent_StepEnd,GameEvent_StepStart,GameEvent_TurnStart } from "@engine/events";
import { type CombatDamageAssignment,type CombatDamageChoice,GameEvent_RequestCombatDamageChoice,GameEvent_SubmitCombatDamageChoice } from "@engine/events/GameEvent_CombatDamageChoice";
import {
    type NumberResolutionChoice,type CardChoice,CardChoicePresentation,CardChoiceVisibility,type CardResolutionChoice,type DamagePreventionAllocationChoice,type ReplacementOrderChoice,
    GameEvent_RequestResolutionChoice,GameEvent_SubmitResolutionChoice,type OptionalChoiceDetails,OptionalDecision,
    type OptionalResolutionChoice,type ResolutionChoice,ResolutionChoiceKind,
} from "@engine/events/GameEvent_ResolutionChoice";
import { GameEvent_LoseGame,GameLossReason } from "@engine/events/GameEvent_LoseGame";
import { GameRecordType } from "@engine/events/GameRecord";
import type { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import { ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import { GameEvent_TakeSpecialAction } from "@engine/events/GameEvent_TakeSpecialAction";
import gameEventManager,{ type GameEvent,GameEvent_Log,GameEventType } from "@engine/events/GameEventManager";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { type CardObject,Spell } from "@engine/GameObject";
import Player from "@engine/Player";
import { Stack } from "@engine/Stack";
import { Step,StepIndex } from "@engine/Step";
import { Exile,Hand,Library,ZoneKind } from "@engine/Zone";

import { observeGame,publicAction } from "@engine/PlayerObservation";
import { playerDecision,type PlayerDecision } from "@engine/PlayerDecision";

class GameOptions {
    allowAutoSkip = false;
    holdPriority?: (player: Player) => boolean;
    mulligans?: boolean;
}

export type SpecialAction = {
    readonly player: Player;
    readonly label: string;
    readonly ability: Ability;
    // A resolved effect may also authorize this action during a mana payment (CR 605.3a).
    readonly manaPaymentUses?: () => number;
};

export default class Game {
    options: GameOptions;
    dealingOpeningHands = false;

    players: Player[] = [];
    stack = new Stack();
    private readonly objectsToCease = new Set<CardObject>();
    // 400.1: All players share one exile zone.
    readonly exile = new Exile();

    currentTurnPlayerID = 0;
    private regularTurnPlayerID = 0;
    private readonly extraTurns: Player[] = [];
    turnNumber = 0;
    readonly recentPublicActions: (ReturnType<typeof publicAction> & { step: string })[] = [];
    currentStepIndex = 0;
    private unlimitedMana = false;
    get infiniteMana() { return this.unlimitedMana; }
    set infiniteMana(value: boolean) {
        if (value !== this.unlimitedMana) gameEventManager.revision++;
        this.unlimitedMana = value;
    }
    pendingTargeter: Targeter | null = null;
    private priority: Player | null = null;
    private pendingPriority: Player | null = null;
    private passes = 0;
    private openingPriorityRound = false;
    private autoAdvance = false;
    private cleanupNeedsPriority = false;
    declarationPlayer: Player | null = null;
    private resolutionChoice: ResolutionChoice | null = null;
    private combatDamageChoice: CombatDamageChoice | null = null;
    private readonly specialActions = new Map<Ability, SpecialAction>();

    // CR 724.2–5: Objects and resources retain their controllers throughout player control.
    private readonly resolutionControllers = new WeakMap<Spell, Map<Player, Player>>();

    controlPlayerDuringResolution(spell: Spell, player: Player, controller: Player) {
        let controllers = this.resolutionControllers.get(spell);
        if (!controllers) this.resolutionControllers.set(spell, controllers = new Map());
        // A controlled player can be instructed to control another player in this same resolution.
        controllers.set(player, controllers.get(controller) ?? controller);
    }

    decisionMakerFor(player: Player): Player {
        const source = this.stack.resolvingObject;
        return source instanceof Spell ? this.resolutionControllers.get(source)?.get(player) ?? player : player;
    }

    get decisionPlayer(): Player | null {
        if (this.isOver) return null;
        const owner = this.resolutionChoice?.player ?? this.pendingTargeter?.player;
        if (owner) return this.decisionMakerFor(owner);
        if (this.combatDamageChoice) return this.combatDamageChoice.player;
        if (this.stack.isResolving || !this.options) return null;
        return this.activePlayer() ?? (this.currentStepIndex === StepIndex.Untap || this.currentStepIndex === StepIndex.Cleanup
            ? this.currentTurnPlayer() : null);
    }

    observe(viewer: Player | number) {
        if (this !== game) throw new Error("Game is no longer active");
        return observeGame(this, typeof viewer === "number" ? this.players[viewer] : viewer);
    }

    private issued?: { key: object | number; chooser: Player; id: number; input: ReturnType<typeof playerDecision> };

    private decisionFor(viewer: Player | number) {
        const chooser = this.decisionPlayer;
        if (game !== this || !chooser || (viewer !== chooser && viewer !== chooser.id)) return null;
        const key = this.resolutionChoice ?? this.pendingTargeter ?? this.combatDamageChoice ?? gameEventManager.revision;
        if (this.issued?.key !== key || this.issued.chooser !== chooser) {
            this.issued = { key, chooser, id: ++nextDecisionId, input: playerDecision(this, chooser, this.resolutionChoice) };
        }
        return this.issued;
    }

    // Omit viewer for a trusted match driver. A seat only receives its own decisions.
    currentDecision(viewer: Player | number = this.decisionPlayer): PlayerDecision | null {
        const issued = this.decisionFor(viewer);
        return issued ? { ...structuredClone(issued.input.view), id: issued.id } : null;
    }

    canSubmitDecision(viewer: Player | number, id: number, answer: unknown): boolean {
        const issued = this.decisionFor(viewer);
        return !!issued && issued.id === id && !!issued.input.command(answer);
    }

    submitDecision(viewer: Player | number, id: number, answer: unknown): boolean {
        const issued = this.decisionFor(viewer);
        if (!issued || issued.id !== id) return false;
        const command = issued.input.command(answer);
        if (!command) return false;
        command();
        return this.decisionFor(viewer)?.id !== id;
    }

    get pendingResolutionChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.Card ? this.resolutionChoice : null;
    }
    get pendingManaPaymentChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.ManaPayment ? this.resolutionChoice : null;
    }
    get pendingManaAmountPaymentChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.ManaAmountPayment ? this.resolutionChoice : null;
    }
    get pendingBasicLandTypeChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.BasicLandType ? this.resolutionChoice : null;
    }
    get pendingColourChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.Colour ? this.resolutionChoice : null;
    }
    get pendingOptionalChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.Optional ? this.resolutionChoice : null;
    }
    get pendingOptionChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.Option ? this.resolutionChoice : null;
    }
    get pendingManaSpendChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.ManaSpend ? this.resolutionChoice : null;
    }
    get pendingXChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.X ? this.resolutionChoice : null;
    }
    get pendingCounterCountChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.CounterCount ? this.resolutionChoice : null;
    }
    get pendingTargetCountChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.TargetCount ? this.resolutionChoice : null;
    }
    get pendingSpellModeChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.SpellMode ? this.resolutionChoice : null;
    }
    get pendingReplacementChoice() {
        const choice = this.resolutionChoice;
        return choice?.kind === ResolutionChoiceKind.ReplacementOrder
            || choice?.kind === ResolutionChoiceKind.DamagePreventionAllocation ? choice : null;
    }
    get hasPendingResolutionChoice() { return this.resolutionChoice !== null; }
    get pendingCombatDamageChoice() { return this.combatDamageChoice; }
    get hasPendingPlayerInput() { return !!(this.pendingTargeter || this.resolutionChoice || this.combatDamageChoice); }
    get isOver() { return this.players.some(player => player.lossReason !== undefined); }
    get priorityPlayer() { return this.isOver || this.hasPendingPlayerInput || this.stack.isResolving ? null : this.priority; }
    canActAsSorcery(player: Player) {
        // CR 307.5: Priority, the active player's main phase, and an empty stack.
        return this.priorityPlayer === player && this.currentTurnPlayer() === player && !this.stack.objects.length
            && (this.currentStepIndex === StepIndex.Main || this.currentStepIndex === StepIndex.SecondMain);
    }

    // CR 117.3a–c: Passing around the table preserves the opening window. Acting or resolving a stack object ends it.
    get isStepStartPriority() {
        return this.openingPriorityRound && !!this.priorityPlayer && !this.declarationPlayer && !this.stack.objects.length;
    }

    get canEndTurn() {
        return this.currentStepIndex === StepIndex.End && !this.stack.objects.length
            && this.priorityPlayer === this.currentTurnPlayer();
    }

    static init() {
        if (game) {
            for (const ability of game.specialActions.keys())
                game.removeSpecialAction(ability);
            for (const zone of [...game.players.flatMap(player => player.zones), game.exile]) {
                for (const object of zone.objects)
                    object.abilities.forEach(ability => ability.cleanup());
            }
            for (const object of game.stack.objects) {
                if (object instanceof Spell)
                    object.abilities.forEach(ability => ability.cleanup());
            }
        }
        CombatManager.reset();
        game = new Game();
        gameEventManager.startGame(() => game.isOver, () => game.settleState(),
            () => game.hasPendingResolutionChoice || !!game.pendingCombatDamageChoice || !!game.pendingTargeter?.required,
            () => game.advanceWhileIdle(), {
                turnOrder: () => [...game.players.slice(game.currentTurnPlayerID), ...game.players.slice(0, game.currentTurnPlayerID)],
                chooseEffect: (player, options, resume) => game.chooseReplacementEffect(player, options, resume),
                allocate: (player, hits, total, action, resume) => game.allocateDamageEffect(player, hits, total, action, resume),
            }, (player, options, next) => game.requestResolutionChoice({
                player, options, sourceName: "Simultaneous timestamps", prompt: "Choose the object with the earliest remaining timestamp.",
                count: 1, presentation: CardChoicePresentation.SingleCardList,
                optionName: card => {
                    if (card.zone instanceof Library)
                        return `Card ${card.zone.objects.length - card.zone.objects.indexOf(card)} from the top`;
                    if (card.zone instanceof Hand && card.owner !== player)
                        return `Card ${card.zone.objects.indexOf(card) + 1}`;
                    return card.displayName;
                },
                ...(options.some(card => card.zone instanceof Hand || card.zone instanceof Library)
                    ? { visibility: CardChoiceVisibility.Private } : { visibility: CardChoiceVisibility.Public, earlierChoices: [] }),
            }, ([card]) => next(card), card => !card.retired),
            (owner, zone, cards, resume) => game.orderZone(owner, zone, cards, resume));
        gameEventManager.records.onBatch(records => {
            for (const record of records) {
                const action = publicAction(record);
                if (action) game.recentPublicActions.push({ ...action, step: Step.toString(game.currentStepIndex) });
            }
            if (game.recentPublicActions.length > 32)
                game.recentPublicActions.splice(0, game.recentPublicActions.length - 32);
        });
        gameEventManager.records.on(GameRecordType.ZoneChanged, ({ oldObject, newObject }) => {
            game.objectsToCease.delete(oldObject);
            if (shouldCeaseToExist(newObject)) game.objectsToCease.add(newObject);
        });
    }

    private orderZone(player: Player, zone: ZoneKind.Library | ZoneKind.Graveyard, cards: CardObject[], resume: () => void) {
        const library = zone === ZoneKind.Library;
        const pile = player[zone].objects;
        const positions = cards.map(card => pile.indexOf(card)).sort((a, b) => a - b);
        const ordered: CardObject[] = [];
        const next = (remaining: CardObject[]) => {
            if (remaining.length === 1) {
                ordered.push(remaining[0]);
                if (library) ordered.reverse();
                positions.forEach((position, i) => { pile[position] = ordered[i]; });
                resume();
                return;
            }
            this.requestResolutionChoice({
                player, options: remaining, count: 1, presentation: CardChoicePresentation.SingleCardList,
                ...(library ? { lookAtOptions: true, sourceName: "Library order", prompt: "Choose the next card in draw order.", visibility: CardChoiceVisibility.Private }
                    : { sourceName: "Graveyard order", prompt: "Choose the lowest of the remaining cards in your graveyard.",
                        visibility: CardChoiceVisibility.Public, earlierChoices: [] }),
            }, ([card]) => {
                ordered.push(card);
                next(remaining.filter(other => other !== card));
            });
        };
        next(cards);
    }

    requestResolutionChoice(details: CardChoice, resume: (cards: readonly CardObject[]) => void,
        isStillEligible?: (card: CardObject) => boolean) {
        const optionZones = new Map(details.options.map(card => [card, card.zone]));
        const choice: CardResolutionChoice = {
            ...details,
            kind: ResolutionChoiceKind.Card,
            preview: details.preview && (cards => {
                if (this.resolutionChoice === choice) details.preview(cards);
            }),
            cancel: details.cancellable
                ? actor => this.submitResolutionChoice(choice, actor, () => true, () => {})
                : undefined,
            canChoose: selected => selected.length >= (choice.minCount ?? choice.count) && selected.length <= choice.count
                && new Set(selected).size === selected.length && selected.every(card => optionZones.has(card)
                    && (isStillEligible ? isStillEligible(card) : !!card.zone && optionZones.get(card) === card.zone)),
            submit: (player, cards) => {
                const selected = [...cards];
                this.submitResolutionChoice(choice, player, () => choice.canChoose(selected), () => resume(selected));
            },
        };
        this.openResolutionChoice(choice);
    }

    requestNumberChoice(details: Omit<NumberResolutionChoice, "submit" | "canChoose">, resume: (value: number) => void,
        legal: (value: number) => boolean = () => true) {
        const choice: NumberResolutionChoice = { ...details,
            canChoose: value => Number.isSafeInteger(value) && value >= 0 && value <= details.max && legal(value),
            submit: (actor, value) => this.submitResolutionChoice(choice, actor,
                () => value === null ? !choice.required : choice.canChoose(value),
                () => { if (value !== null) resume(value); }),
        };
        this.openResolutionChoice(choice);
    }

    requestOptionalChoice(details: OptionalChoiceDetails, resume: (decision: OptionalDecision) => void) {
        const choice: OptionalResolutionChoice = {
            ...details,
            kind: ResolutionChoiceKind.Optional,
            submit: (player, decision) => this.submitResolutionChoice(choice, player,
                () => decision === OptionalDecision.Accept || decision === OptionalDecision.Decline,
                () => resume(decision)),
        };
        this.openResolutionChoice(choice);
    }

    openResolutionChoice(choice: ResolutionChoice) {
        if (this.hasPendingPlayerInput)
            throw new Error("A player choice is already pending");

        this.resolutionChoice = choice;
        gameEventManager.addEvent(new GameEvent_RequestResolutionChoice(choice, this.decisionMakerFor(choice.player)));
    }

    submitResolutionChoice(choice: ResolutionChoice, player: Player, accept: () => boolean, resume: () => void) {
        if (game !== this || this.resolutionChoice !== choice || player !== this.decisionMakerFor(choice.player))
            return;

        const event = new GameEvent_SubmitResolutionChoice(choice, player, () => {
            if (this.resolutionChoice !== choice || !accept())
                return false;

            this.resolutionChoice = null;
            return true;
        });
        event.then(resume);
        gameEventManager.addEvent(event);
    }

    requestCombatDamageChoice(details: CombatDamageAssignment, reassign: boolean,
        allowsSplit: (amounts: readonly number[]) => boolean, resume: (amounts: readonly number[]) => void) {
        if (this.hasPendingPlayerInput)
            throw new Error("A player choice is already pending");

        const choice: CombatDamageChoice = {
            ...details,
            reassign,
            canAssign: amounts => amounts.length === details.recipients.length
                && amounts.every(amount => Number.isSafeInteger(amount) && amount >= 0)
                && amounts.reduce((sum, amount) => sum + amount, 0) === details.total && allowsSplit(amounts),
            submit: (player, amounts) => {
                if (game !== this || this.combatDamageChoice !== choice || player !== choice.player)
                    return;

                const assigned = [...amounts];
                gameEventManager.addEvent(new GameEvent_SubmitCombatDamageChoice(choice, () => {
                    if (this.combatDamageChoice !== choice || !choice.canAssign(assigned))
                        return false;

                    this.combatDamageChoice = null;
                    resume(assigned);
                    return true;
                }));
            },
        };
        this.combatDamageChoice = choice;
        gameEventManager.addEvent(new GameEvent_RequestCombatDamageChoice(choice));
    }

    private chooseReplacementEffect(player: Player, options: readonly string[], resume: (index: number) => void) {
        const choice: ReplacementOrderChoice = {
            kind: ResolutionChoiceKind.ReplacementOrder,
            player,
            sourceName: "Replacement effects",
            options,
            submit: (actor, index) => this.submitResolutionChoice(choice, actor,
                () => Number.isInteger(index) && index >= 0 && index < options.length, () => resume(index)),
        };
        this.openResolutionChoice(choice);
    }

    private allocateDamageEffect(player: Player, hits: readonly GameEvent_DealDamage[], total: number,
        action: DamageAllocationAction, resume: (amounts: readonly number[]) => void) {
        const choice: DamagePreventionAllocationChoice = {
            kind: ResolutionChoiceKind.DamagePreventionAllocation,
            player,
            sourceName: action === DamageAllocationAction.Redirect ? "Damage redirection" : "Damage prevention",
            hits,
            total,
            action,
            canAssign: amounts => amounts.length === hits.length
                && amounts.every((amount, i) => Number.isSafeInteger(amount) && amount >= 0 && amount <= hits[i].amount)
                && amounts.reduce((sum, amount) => sum + amount, 0) === total,
            submit: (actor, amounts) => {
                const selection = [...amounts];
                this.submitResolutionChoice(choice, actor, () => choice.canAssign(selection),
                    () => resume(selection));
            },
        };
        this.openResolutionChoice(choice);
    }

    addPlayer(deck: number[]): Player {
        const id = this.players.length;
        const player = new Player(id, deck);
        this.players.push(player);

        return player;
    }
    currentTurnPlayer(): Player {
        return this.players[this.currentTurnPlayerID];
    }
    activePlayer(): Player | null {
        return this.isOver ? null : this.declarationPlayer ?? this.priorityPlayer;
    }
    randomOpponent(player: Player): Player {
        return this.players[(player.id + 1) % this.players.length]; // TODO: Randomize
    }

    startGame(options?: GameOptions) {
        this.options = options ?? new GameOptions();
        this.pendingTargeter = null;
        if (this.options.mulligans) this.currentStepIndex = StepIndex.OpeningHand;

        gameEventManager.addEvent(new GameEvent_Log(GameEventType.Log, "Game started"));

        // Shuffle libraries
        for (const player of this.players) {
            player.library.shuffle();
        }

        this.dealingOpeningHands = true;
        try {
            for (const player of this.players)
                gameEventManager.addEvent(new GameEvent_DrawCards(player, openingHandSize));
        } finally {
            this.dealingOpeningHands = false;
        }

        this.currentTurnPlayerID = 0;
        this.regularTurnPlayerID = 0;
        this.extraTurns.length = 0;
        this.turnNumber = 0;
        const begin = () => {
            this.requestTurn(this.players[0], 0, []);
            this.autoAdvance = this.options.allowAutoSkip;
            this.checkState();
        };
        if (this.options.mulligans) chooseOpeningHands(this, begin);
        else begin();
    }

    advance(player: Player | null): boolean {
        if (this.isOver || !this.options || this.hasPendingPlayerInput || this.stack.isResolving || player !== this.activePlayer())
            return false;

        this.autoAdvance = this.options.allowAutoSkip;
        if (this.declarationPlayer)
            return this.confirmDeclaration();
        if (player)
            return this.passPriority(player);
        if (this.currentStepIndex === StepIndex.Untap || this.currentStepIndex === StepIndex.Cleanup)
            return this.nextStep(this.options.allowAutoSkip);
        return false;
    }

    notePriorityAction() {
        // 117.3c, 117.4: A player retains priority after acting and starts a new round of passes.
        this.openingPriorityRound = false;
        this.passes = 0;
    }

    registerSpecialActionUntilEndOfTurn(action: SpecialAction) {
        const { ability } = action;
        if (!ability.activatable || this.specialActions.has(ability))
            return;

        ability.slate.CONTROLLER = [action.player];
        ability.setup();
        this.specialActions.set(ability, action);
        // 514.2: The permission and its ability parts expire during cleanup.
        gameEventManager.onGamePerformed(GameEventType.Cleanup, () => this.removeSpecialAction(ability), { once: true });
    }

    private removeSpecialAction(ability: Ability) {
        if (this.specialActions.delete(ability))
            ability.cleanup();
    }

    getSpecialActions(player: Player) {
        if (player !== this.priorityPlayer || this.declarationPlayer)
            return [];

        return [...this.specialActions.values()].filter(action => action.player === player && action.ability.canActivate(ManaCostAction.TakeSpecialAction));
    }

    getManaPaymentActions(player: Player) {
        return [...this.specialActions.values()].filter(action => action.player === player
            && action.manaPaymentUses?.() > 0 && action.ability.canPayNonmanaActivationCosts());
    }

    takeSpecialAction(player: Player, action: SpecialAction) {
        if (!this.getSpecialActions(player).includes(action)) return;
        ManaPaymentSelection.offerForAutoPay(player, action.ability.activationManaCost(ManaCostAction.TakeSpecialAction),
            action.ability.source.name, payment => gameEventManager.addEvent(this.specialActionEvent(player, action, false, payment)));
    }

    takeManaPaymentAction(player: Player, action: SpecialAction) {
        return gameEventManager.performForPayment(this.specialActionEvent(player, action, true));
    }

    private specialActionEvent(player: Player, action: SpecialAction, duringPayment: boolean, payment?: SelectedManaPayment) {
        return new GameEvent_TakeSpecialAction(`Player ${player.id} · ${action.label}`, () => {
            const allowed = duringPayment ? playerActionManager.isPayingManaCost(player) && this.getManaPaymentActions(player).includes(action)
                : this.getSpecialActions(player).includes(action);
            if (game !== this || !allowed) return false;
            return afterSuccess(action.ability.payActivationCost(ManaCostAction.TakeSpecialAction, undefined, payment), () => {
                if (!duringPayment) this.notePriorityAction();
                action.ability.resolveActivation();
                return true;
            });
        });
    }

    private passPriority(player: Player): boolean {
        this.passes++;
        if (this.passes < this.players.length) {
            this.priority = null;
            this.pendingPriority = this.players[(player.id + 1) % this.players.length];
            return true;
        }

        // 117.4: A full round of passes resolves one object or ends the step.
        this.setPriority(null);
        this.passes = 0;
        if (this.stack.resolveTop(resolved => {
            this.openingPriorityRound = false;
            // A prevented zone change can leave the same spell on the stack.
            if (!resolved)
                this.autoAdvance = false;
            this.pendingPriority = this.currentTurnPlayer();
        }))
            return true;

        if (this.currentStepIndex === StepIndex.Cleanup) {
            // 514.3a: Priority in cleanup is followed by another cleanup step.
            this.endStep(this.currentStepIndex);
            this.startStep();
            return true;
        }
        return this.nextStep(this.autoAdvance, true);
    }

    private confirmDeclaration(): boolean {
        const step = this.currentStep();
        if (step.canConfirm?.() === false)
            return false;

        this.declarationPlayer = null;
        step.confirm?.();
        if (CombatManager.declaredAnyAttackers) this.openingPriorityRound = false;
        // 508.2, 509.2: The turn player gets priority after combat declarations.
        this.pendingPriority = this.currentTurnPlayer();
        return true;
    }

    private setPriority(player: Player | null) {
        if (this.priority === player)
            return;

        this.priority = player;
        gameEventManager.addEvent(new GameEvent_PriorityChanged(player));
    }

    nextStep(doAutoSkip: boolean, skipEmptyCombat = false): boolean {
        if (this.isOver || this.hasPendingPlayerInput || this.stack.isResolving || this.stack.objects.length
            || (this.declarationPlayer && !this.confirmDeclaration()))
            return false;

        this.setPriority(null);
        this.pendingPriority = null;
        this.passes = 0;
        this.autoAdvance = doAutoSkip;
        this.endStep(this.currentStepIndex);
        this.startNextStep(skipEmptyCombat);
        return true;
    }

    private startNextStep(skipEmptyCombat = false) {
        if (this.currentStepIndex === StepIndex.Cleanup) {
            this.requestNextTurn(this.turnNumber + 1, []);
            return;
        }

        // 508.8: Without attackers, go straight from declare attackers to end of combat.
        if (skipEmptyCombat && this.currentStepIndex === StepIndex.DeclareAttackers
            && !CombatManager.declaredAnyAttackers && !CombatManager.attackingCreatures.size) {
            this.currentStepIndex = StepIndex.EndOfCombat;
        } else if (this.currentStepIndex === StepIndex.DeclareBlockers) {
            // 510.4: Insert the first damage step only when a combatant has first or double strike.
            this.currentStepIndex = CombatManager.prepareFirstStrikeDamage()
                ? StepIndex.FirstStrikeDamage : StepIndex.CombatDamage;
        } else {
            this.currentStepIndex++;
        }

        this.startStep();
    }

    private requestNextTurn(number: number, firstActions: GameEvent[]) {
        // 500.7: The newest extra turn comes first and doesn't advance regular turn order.
        const extra = this.extraTurns.pop();
        if (!extra)
            this.regularTurnPlayerID = (this.regularTurnPlayerID + 1) % this.players.length;
        this.requestTurn(extra ?? this.players[this.regularTurnPlayerID], number, firstActions);
    }

    private requestTurn(player: Player, number: number, firstActions: GameEvent[]) {
        this.currentStepIndex = StepIndex.BetweenTurns;
        gameEventManager.addEvent(new GameEvent_BeginTurn(player, () => {
            this.currentTurnPlayerID = player.id;
            this.turnNumber = number;
            gameEventManager.records.startTurn();
            this.recentPublicActions.length = 0;
            player.lastTurnStartedAt = number;
            // 614.10b: Actions following skipped turns happen first in the next turn actually taken.
            gameEventManager.addEvents(firstActions);
            gameEventManager.continueResolution(() => {
                this.currentStepIndex = StepIndex.Untap;
                gameEventManager.performImmediate(new GameEvent_TurnStart(player));
                this.startStep();
            });
        }, action => {
            if (action) firstActions.push(action);
            this.requestNextTurn(number, firstActions);
        }));
    }

    addExtraTurn(player: Player) {
        this.extraTurns.push(player);
    }

    skipToNextTurn(): boolean {
        return this.goToStep(StepIndex.Untap, this.options.allowAutoSkip);
    }
    skipToNextPhase(): boolean {
        const nextPhaseIndex = (Step.phaseIndex(this.currentStepIndex) + 1) % Step.NUM_PHASES;
        return this.goToStep(Step.phaseStart(nextPhaseIndex));
    }
    goToStep(index: StepIndex, autoSkip = false): boolean {
        const targetTurn = index > this.currentStepIndex ? this.turnNumber : this.turnNumber + 1;
        if (!Step.all[index] || !this.nextStep(false))
            return false;

        const advance = () => {
            // When the requested step is skipped, stop at the first step that follows it.
            if (this.turnNumber > targetTurn || (this.turnNumber === targetTurn && this.currentStepIndex >= index)) {
                this.autoAdvance = autoSkip;
                return;
            }

            if (this.nextStep(false))
                gameEventManager.onIdle(advance);
        };
        gameEventManager.onIdle(advance);
        return true;
    }
    private advanceWhileIdle(): boolean {
        if (!this.autoAdvance || this.hasPendingPlayerInput || this.stack.isResolving)
            return false;

        if (this.declarationPlayer)
            return !playerActionManager.playerHasActions(this.declarationPlayer, true) && this.confirmDeclaration();

        const player = this.priorityPlayer;
        if (player) {
            // 505.2 and 505.6: Pause for the active player's pass before ending either main phase.
            const mainPhase = this.currentStepIndex === StepIndex.Main || this.currentStepIndex === StepIndex.SecondMain;
            const awaitingMainPhasePass = mainPhase && player === this.currentTurnPlayer() && !this.stack.objects.length;
            return !awaitingMainPhasePass && !this.canEndTurn
                && !this.options.holdPriority?.(player) && playerActionManager.shouldAutoPassPriority(player)
                && this.passPriority(player);
        }
        return this.advance(null);
    }
    private startStep() {
        // 103.8a, 614.10: Skip a step before its turn-based actions or step-start triggers.
        if ((this.currentStepIndex === StepIndex.Draw && this.turnNumber === 0 && this.players.length === 2)
            || !gameEventManager.checkEvent(new GameEvent_CheckStep(this.currentTurnPlayer(), this.currentStepIndex))) {
            this.startNextStep();
            return;
        }

        const index = this.currentStepIndex;
        const player = this.currentTurnPlayer();
        const step = Step.all[index];
        this.openingPriorityRound = index !== StepIndex.Untap && index !== StepIndex.Cleanup;
        this.cleanupNeedsPriority = false;
        this.declarationPlayer = step.declarationPlayer?.(player) ?? null;
        step.onStart?.(player);
        if (!this.declarationPlayer && index !== StepIndex.Untap && index !== StepIndex.Cleanup)
            this.pendingPriority = player;
        const announce = () => gameEventManager.addEvent(new GameEvent_StepStart(player, index));
        if (this.hasPendingResolutionChoice) gameEventManager.continueResolution(announce);
        else announce();
    }
    private endStep(index: StepIndex) {
        Step.all[index].onEnd?.(this.currentTurnPlayer());

        // 106.4
        for (const player of this.players) {
            player.manaPool.fill(0);
        }
        gameEventManager.addEvent(new GameEvent_StepEnd(this.currentTurnPlayer(), index));
    }

    currentStep() {
        return Step.all[this.currentStepIndex];
    }

    checkState() {
        gameEventManager.performAllEvents();
    }

    private settleState(): boolean {
        if (this.stack.finishResolution())
            return true;

        // 502.4: The untap step has no priority check. Cleanup still checks under 514.3a.
        if (this.options && (this.currentStepIndex === StepIndex.Untap || this.currentStepIndex === StepIndex.OpeningHand))
            return false;

        const actions: GameEvent[] = [];
        for (const player of this.players) {
            // CR 704.5a: Check life totals together with the other state-based actions.
            if (player.life <= 0)
                actions.push(new GameEvent_LoseGame(player, GameLossReason.LifeTotal));
            // CR 704.5b: Count attempts only since the last state-based check, even if the loss is prevented.
            if (player.attemptedDrawFromEmptyLibrary) {
                player.attemptedDrawFromEmptyLibrary = false;
                actions.push(new GameEvent_LoseGame(player, GameLossReason.EmptyLibrary));
            }
            for (const permanent of player.battlefield.objects)
                permanent.checkState(actions);
        }

        for (const object of this.objectsToCease) {
            if (object.retired) this.objectsToCease.delete(object);
            else actions.push(new GameEvent_CeaseToExist(object));
        }

        // 117.5 and 704.3: Repeat the checks before putting waiting triggers on the stack.
        const handlingActions = actions.length > 0 && (gameEventManager.performSimultaneous(actions) || this.hasPendingResolutionChoice);
        const triggersAdded = !handlingActions && !this.declarationPlayer && !this.hasPendingPlayerInput
            && this.stack.putWaitingTriggersOnStack();
        if (this.options && this.currentStepIndex === StepIndex.Cleanup && (handlingActions || triggersAdded))
            this.cleanupNeedsPriority = true;
        if (handlingActions || triggersAdded)
            return true;

        if (this.stack.isResolving)
            return false;

        if (this.pendingPriority || this.cleanupNeedsPriority) {
            const player = this.pendingPriority ?? this.currentTurnPlayer();
            this.pendingPriority = null;
            this.cleanupNeedsPriority = false;
            this.setPriority(player);
            return true;
        }
        return false;
    }

    reset() {
        this.combatDamageChoice = null;
        CombatManager.reset();
    }
}

let nextDecisionId = 0;
export let game: Game;
