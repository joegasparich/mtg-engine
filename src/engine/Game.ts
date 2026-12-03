import { afterSuccess } from "@engine/ActionResult";
import { chooseOpeningHands,openingHandSize } from "@engine/mulligans";
import type { Ability } from "@engine/abilities";
import playerActionManager,{ Targeter } from "@engine/actions/PlayerActionManager";
import { GameEvent_CeaseToExist,shouldCeaseToExist } from "@engine/events/GameEvent_CeaseToExist";
import { CombatManager } from "@engine/CombatManager";
import CommanderRules from "@engine/CommanderRules";
import { CounterKind,countersOn } from "@engine/Counters";
import { DamageAllocationAction } from "@engine/effects/DamagePrevention";
import { GameEvent_BeginTurn,GameEvent_CheckStep,GameEvent_DrawCards,GameEvent_PriorityChanged,GameEvent_StepEnd,GameEvent_StepStart,GameEvent_TurnStart } from "@engine/events";
import { type CombatDamageAssignment,type CombatDamageChoice,GameEvent_RequestCombatDamageChoice,GameEvent_SubmitCombatDamageChoice } from "@engine/events/GameEvent_CombatDamageChoice";
import {
    type NumberResolutionChoice,type CardChoice,CardChoicePresentation,CardChoiceVisibility,type CardResolutionChoice,type DamagePreventionAllocationChoice,type PublicCardSelection,type ReplacementOrderChoice,
    GameEvent_RequestResolutionChoice,GameEvent_SubmitResolutionChoice,type OptionalChoiceDetails,OptionalDecision,type OptionChoice,ManaPaymentDecision,
    type ModeChoice,type OptionalResolutionChoice,type ResolutionChoice,ResolutionChoiceKind,
} from "@engine/events/GameEvent_ResolutionChoice";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_LeaveGame,LeaveGameReason } from "@engine/events/GameEvent_LeaveGame";
import { GameEvent_LoseGame,GameLossReason } from "@engine/events/GameEvent_LoseGame";
import { GameRecordType } from "@engine/events/GameRecord";
import type { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import { ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import { GameEvent_TakeSpecialAction } from "@engine/events/GameEvent_TakeSpecialAction";
import gameEventManager,{ type GameEvent,GameEvent_Log,GameEventType } from "@engine/events/GameEventManager";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { CardObject,type Permanent,Spell,StackAbility } from "@engine/GameObject";
import Player from "@engine/Player";
import { Stack } from "@engine/Stack";
import { Step,StepIndex } from "@engine/Step";
import { Battlefield,Exile,Hand,Library,ZoneKind } from "@engine/Zone";

import { observeGame,publicAction } from "@engine/PlayerObservation";
import { playerDecision,type PlayerDecision } from "@engine/PlayerDecision";
import { Subgame } from "@engine/subgame";
import { CardSupertype } from "~/defs";
import type { CardDef } from "~/defs";

export enum GameVariant {
    Regular,
    Commander,
}

class GameOptions {
    allowAutoSkip = false;
    holdPriority?: (player: Player) => boolean;
    mulligans?: boolean;
    startingSeat?: number;
    onSubgame?: (request: Subgame) => void;
}

export type SpecialAction = {
    readonly player: Player;
    readonly label: string;
    readonly ability: Ability;
    // A resolved effect may also authorize this action during a mana payment (CR 605.3a).
    readonly manaPaymentUses?: () => number;
    readonly onTake?: () => void;
};

export default class Game {
    readonly commander?: CommanderRules;

    private constructor(variant: GameVariant) {
        if (variant === GameVariant.Commander) this.commander = new CommanderRules(this);
    }

    options: GameOptions;
    dealingOpeningHands = false;
    pendingSubgame?: Subgame;

    playSubgame(onReturn: (nonwinners: Player[]) => void) {
        if (this.pendingSubgame) throw new Error("A subgame is already in progress");
        const request = new Subgame(this, onReturn);
        this.pendingSubgame = request;
        this.options?.onSubgame?.(request);
    }

    players: Player[] = [];
    stack = new Stack();
    private readonly objectsToCease = new Set<CardObject>();
    // 400.1: All players share one exile zone.
    readonly exile = new Exile();

    currentTurnPlayerID = 0;
    private regularTurnPlayerID = 0;
    private readonly extraTurns: Player[] = [];
    private regularRound = 1;
    get roundNumber() { return this.regularRound; }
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
    private readonly passed = new Set<Player>();
    private openingPriorityRound = false;
    private autoAdvance = false;
    private cleanupNeedsPriority = false;
    declarationPlayer: Player | null = null;
    private resolutionChoice: ResolutionChoice | null = null;
    private readonly openingChoices = new Map<Player, ResolutionChoice>();
    private substituteChooser?: Player;
    private readonly refreshCardChoices = new WeakMap<CardResolutionChoice, () => boolean>();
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
        if (player.lossReason !== undefined) {
            if (this.resolutionChoice?.player === player && this.substituteChooser && this.substituteChooser.lossReason === undefined)
                return this.substituteChooser;
            return this.turnOrder(player.id + 1)[0];
        }
        const source = this.stack.resolvingObject;
        const controller = source instanceof Spell && this.resolutionControllers.get(source)?.get(player);
        return controller && controller.lossReason === undefined ? controller : player;
    }

    get decisionPlayer(): Player | null {
        if (this.isOver || this.pendingSubgame) return null;
        const owner = this.firstOpeningChoice?.player ?? this.resolutionChoice?.player ?? this.pendingTargeter?.player;
        if (owner) return this.decisionMakerFor(owner);
        if (this.combatDamageChoice) return this.combatDamageChoice.player;
        if (this.stack.isResolving || !this.options) return null;
        return this.activePlayer() ?? (this.currentStepIndex === StepIndex.Untap || this.currentStepIndex === StepIndex.Cleanup
            ? this.turnOrder()[0] : null);
    }

    observe(viewer: Player | number | null, includeArtwork = false) {
        if (this !== game) throw new Error("Game is no longer active");
        const player = typeof viewer === "number" ? this.players[viewer] : viewer;
        if (player === undefined) throw new Error("Unknown observer seat");
        return gameEventManager.effects.layers.withSnapshot(() => observeGame(this, player, includeArtwork));
    }

    private get firstOpeningChoice(): ResolutionChoice | undefined {
        return this.openingChoices.values().next().value;
    }

    hasDecisionFor(player: Player | null) {
        return !!player && !this.isOver && (this.openingChoices.size
            ? this.openingChoices.has(player) : this.decisionPlayer === player);
    }

    private readonly issued = new Map<Player, { key: object | number; id: number; input: ReturnType<typeof playerDecision> }>();

    private decisionFor(viewer: Player | number) {
        const chooser = typeof viewer === "number" ? this.players[viewer] : viewer;
        if (game !== this || !this.hasDecisionFor(chooser)) return null;
        const choice = this.openingChoices.get(chooser) ?? this.resolutionChoice;
        const key = choice ?? this.pendingTargeter ?? this.combatDamageChoice ?? gameEventManager.revision;
        let issued = this.issued.get(chooser);
        if (issued?.key !== key) {
            issued = { key, id: ++nextDecisionId,
                input: gameEventManager.effects.layers.withSnapshot(() => playerDecision(this, chooser, choice)) };
            this.issued.set(chooser, issued);
        }
        return issued;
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
        const choice = this.firstOpeningChoice ?? this.resolutionChoice;
        return choice?.kind === ResolutionChoiceKind.Card ? choice : null;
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
        const choice = this.firstOpeningChoice ?? this.resolutionChoice;
        return choice?.kind === ResolutionChoiceKind.Optional ? choice : null;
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
    get pendingModeChoice() {
        return this.resolutionChoice?.kind === ResolutionChoiceKind.Mode ? this.resolutionChoice : null;
    }
    get pendingReplacementChoice() {
        const choice = this.resolutionChoice;
        return choice?.kind === ResolutionChoiceKind.ReplacementOrder
            || choice?.kind === ResolutionChoiceKind.DamagePreventionAllocation ? choice : null;
    }
    get hasPendingResolutionChoice() { return this.openingChoices.size > 0 || this.resolutionChoice !== null; }
    get pendingCombatDamageChoice() { return this.combatDamageChoice; }
    get hasPendingPlayerInput() { return !!(this.pendingSubgame || this.pendingTargeter || this.hasPendingResolutionChoice || this.combatDamageChoice); }
    get remainingPlayers() { return this.players.filter(player => player.lossReason === undefined); }
    drawn = false;
    get isOver() {
        return this.drawn || (this.players.some(player => player.lossReason !== undefined) && this.remainingPlayers.length <= 1);
    }
    get winner() { return this.isOver && !this.drawn ? this.remainingPlayers[0] : undefined; }

    // CR 101.4: Keep seat IDs stable, including when the active player has left.
    turnOrder(start = this.currentTurnPlayerID): Player[] {
        return [...this.players.slice(start), ...this.players.slice(0, start)].filter(player => player.lossReason === undefined);
    }

    opponentsOf(player: Player) {
        return this.turnOrder(player.id + 1).filter(other => other !== player);
    }
    // Keep the actor available to rules checks while their action is awaiting a choice.
    get priorityHolder() { return this.priority; }
    get priorityPlayer() { return this.isOver || this.hasPendingPlayerInput || this.stack.isResolving ? null : this.priorityHolder; }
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

    static init(variant = GameVariant.Regular) {
        if (game) {
            for (const ability of game.specialActions.keys())
                game.removeSpecialAction(ability);
            for (const zone of [...game.players.flatMap(player => player.zones), game.exile, game.commander?.zone]) {
                if (!zone) continue;
                for (const object of zone.objects)
                    object.abilities.forEach(ability => ability.cleanup());
            }
            for (const object of game.stack.objects) {
                if (object instanceof Spell)
                    object.abilities.forEach(ability => ability.cleanup());
            }
        }
        CombatManager.reset();
        game = new Game(variant);
        gameEventManager.startGame(() => game.isOver || !!game.pendingSubgame, () => game.settleState(),
            () => game.hasPendingResolutionChoice || !!game.pendingCombatDamageChoice || !!game.pendingTargeter?.required,
            () => game.advanceWhileIdle(), {
                turnOrder: () => game.turnOrder(),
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
        gameEventManager.records.onBatch(records => {
            if (game.players.length > 2 && records.some(record => record.type === GameRecordType.PlayerLost))
                game.removeDepartedPlayers();
        });
        gameEventManager.records.on(GameRecordType.ZoneChanged, ({ oldObject, newObject }) => {
            game.objectsToCease.delete(oldObject);
            if (shouldCeaseToExist(newObject)) game.objectsToCease.add(newObject);
        });
    }

    private removeDepartedPlayers() {
        // CR 800.4a: Owned objects depart together. Re-evaluate control before exiling anything.
        const zones = [...this.players.flatMap(player => player.zones), this.exile, this.stack,
            ...(this.commander ? [this.commander.zone] : [])];
        const leaving = zones.flatMap(zone => [...(zone instanceof Battlefield ? zone.includePhasedOut() : zone.objects)] as (CardObject | StackAbility)[])
            .filter((object): object is CardObject => object instanceof CardObject && object.owner.lossReason !== undefined);
        if (leaving.length) gameEventManager.performSimultaneous(leaving.map(card => new GameEvent_LeaveGame(card, LeaveGameReason.OwnerLeft)), { afterGameOver: true });
        const exile: GameEvent_ChangeCardZone[] = [];
        for (const object of [...this.stack.objects]) {
            if (object.controller.lossReason === undefined) continue;
            if (object instanceof StackAbility) this.stack.onLeave(object);
            else exile.push(new GameEvent_ChangeCardZone(object, this.exile));
        }
        for (const player of this.players) {
            if (player.lossReason === undefined) continue;
            for (const permanent of player.battlefield.objects)
                exile.push(new GameEvent_ChangeCardZone(permanent, this.exile));
        }
        if (exile.length) gameEventManager.performSimultaneous(exile, { afterGameOver: true });
        if (this.isOver) return;
        if (this.pendingTargeter?.player.lossReason !== undefined) this.pendingTargeter = null;
        if (this.combatDamageChoice) {
            // CR 800.4e: Rebuild the uncommitted assignment using the surviving combatants.
            this.combatDamageChoice = null;
            CombatManager.assignCombatDamage(this.currentStepIndex === StepIndex.FirstStrikeDamage);
        }
        if (this.priority && this.priority.lossReason !== undefined) {
            this.pendingPriority = this.turnOrder(this.priority.id + 1)[0];
            this.setPriority(null);
        }
        if (this.pendingPriority?.lossReason !== undefined)
            this.pendingPriority = this.turnOrder(this.pendingPriority.id + 1)[0];
        if (this.declarationPlayer?.lossReason !== undefined) {
            const previous = this.declarationPlayer;
            this.declarationPlayer = null;
            if (this.currentStepIndex !== StepIndex.DeclareBlockers || !CombatManager.beginNextBlockerDeclaration(previous)) {
                this.currentStep().confirm?.();
                this.pendingPriority = this.turnOrder()[0];
            }
        }
        if (this.resolutionChoice?.kind === ResolutionChoiceKind.Card && this.refreshCardChoices.get(this.resolutionChoice)?.()) return;
        if (this.resolutionChoice && (this.resolutionChoice.player.lossReason !== undefined || this.substituteChooser?.lossReason !== undefined)) {
            const choice = this.resolutionChoice;
            this.resolutionChoice = null;
            this.openResolutionChoice(choice);
        }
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
                if (!card) return resume();
                ordered.push(card);
                next(remaining.filter(other => other !== card));
            });
        };
        next(cards);
    }

    requestResolutionChoice(details: CardChoice, resume: (cards: readonly CardObject[]) => void,
        isStillEligible?: (card: CardObject) => boolean) {
        const optionZones = new Map(details.options.map(card => [card, card.zone]));
        const eligible = (card: CardObject) => optionZones.has(card)
            && (isStillEligible ? isStillEligible(card) : !!card.zone && optionZones.get(card) === card.zone);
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
                && new Set(selected).size === selected.length && selected.every(eligible),
            submit: (player, cards) => {
                const selected = [...cards];
                this.submitResolutionChoice(choice, player, () => choice.canChoose(selected), () => resume(selected));
            },
        };
        this.refreshCardChoices.set(choice, () => {
            const options = details.options.filter(eligible);
            if (options.length === details.options.length) return false;
            // CR 609.3: Continue with the available cards if a seat leaves during a choice.
            this.submitResolutionChoice(choice, this.decisionMakerFor(choice.player), () => true, () => {
                if (!options.length) return resume([]);
                const updated = { ...details, options };
                if (!updated.presentation || updated.presentation === CardChoicePresentation.ChaosOrbThrow
                    || updated.presentation === CardChoicePresentation.MultiCardList) {
                    updated.count = Math.min(updated.count, options.length);
                    if (updated.minCount !== undefined) updated.minCount = Math.min(updated.minCount, updated.count);
                }
                this.requestResolutionChoice(updated, resume, isStillEligible);
            });
            return true;
        });
        this.openResolutionChoice(choice);
    }

    requestNumberChoice(details: Omit<NumberResolutionChoice, "submit" | "canChoose">, resume: (value: number) => void,
        legal: (value: number) => boolean = () => true) {
        const choice: NumberResolutionChoice = { ...details,
            canChoose: value => Number.isSafeInteger(value) && value >= (details.min ?? 0) && value <= details.max && legal(value),
            submit: (actor, value) => this.submitResolutionChoice(choice, actor,
                () => value === null ? !choice.required : choice.canChoose(value),
                () => { if (value !== null) resume(value); }),
        };
        this.openResolutionChoice(choice);
    }

    requestModeChoice(details: Omit<ModeChoice, "kind" | "submit">, resume: (mode: number) => void,
        legal: (mode: number) => boolean) {
        const choice: ModeChoice = {
            ...details, kind: ResolutionChoiceKind.Mode,
            submit: (actor, mode) => this.submitResolutionChoice(choice, actor,
                () => mode === null ? !choice.required : Number.isInteger(mode) && choice.options[mode]?.enabled && legal(mode),
                () => { if (mode !== null) resume(mode); }),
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
        const source = this.stack.resolvingObject;
        // CR 800.4f–h: A departed seat cannot pay. For other instructions the
        // object's controller chooses a substitute. Rules choices go to the next living seat.
        if (choice.player.lossReason !== undefined && source?.controller && source.controller.lossReason === undefined) {
            const candidates = this.opponentsOf(source.controller);
            if (candidates.length > 1 && choice.kind !== ResolutionChoiceKind.ManaPayment && choice.kind !== ResolutionChoiceKind.ManaAmountPayment) {
                const select: OptionChoice = {
                    kind: ResolutionChoiceKind.Option, player: source.controller, sourceName: choice.sourceName,
                    prompt: "Choose a player to make the departed opponent’s choice.",
                    options: candidates.map(player => player.name),
                    submit: (actor, index) => this.submitResolutionChoice(select, actor,
                        () => Number.isInteger(index) && !!candidates[index], () => this.presentChoice(choice, candidates[index])),
                };
                this.presentChoice(select);
                return;
            }
            this.presentChoice(choice, candidates[0]);
        } else this.presentChoice(choice);
    }

    private presentChoice(choice: ResolutionChoice, substitute?: Player) {
        if (this.currentStepIndex === StepIndex.OpeningHand) {
            if (this.openingChoices.has(choice.player)) throw new Error("This player already has an opening hand choice");
            this.openingChoices.set(choice.player, choice);
            gameEventManager.addEvent(new GameEvent_RequestResolutionChoice(choice, choice.player));
            return;
        }
        if (this.hasPendingPlayerInput)
            throw new Error("A player choice is already pending");

        this.resolutionChoice = choice;
        this.substituteChooser = substitute;
        if (choice.player.lossReason !== undefined) {
            const chooser = this.decisionMakerFor(choice.player);
            if (choice.kind === ResolutionChoiceKind.ManaPayment) return choice.submit(chooser, ManaPaymentDecision.Decline);
            if (choice.kind === ResolutionChoiceKind.ManaAmountPayment) return choice.submit(chooser, 0);
        }
        gameEventManager.addEvent(new GameEvent_RequestResolutionChoice(choice, this.decisionMakerFor(choice.player)));
    }

    submitResolutionChoice(choice: ResolutionChoice, player: Player, accept: () => boolean, resume: () => void) {
        const isPending = () => (this.openingChoices.get(choice.player) ?? this.resolutionChoice) === choice;
        if (game !== this || !isPending() || player !== this.decisionMakerFor(choice.player))
            return;

        const event = new GameEvent_SubmitResolutionChoice(choice, player, () => {
            if (!isPending() || !accept())
                return false;

            if (!this.openingChoices.delete(choice.player)) {
                this.resolutionChoice = null;
                this.substituteChooser = undefined;
            }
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

    addPlayer(deck: ConstructorParameters<typeof Player>[1], name?: string, commander?: CardDef): Player {
        const id = this.players.length;
        const player = new Player(id, deck, name);
        this.players.push(player);
        if (commander) this.commander?.designate(player, commander);

        return player;
    }
    currentTurnPlayer(): Player | null {
        const seat = this.players[this.currentTurnPlayerID];
        return seat?.lossReason === undefined ? seat : null;
    }
    activePlayer(): Player | null {
        return this.isOver ? null : this.declarationPlayer ?? this.priorityPlayer;
    }

    startGame(options?: GameOptions) {
        this.options = options ?? new GameOptions();
        if (!this.players[this.options.startingSeat ?? 0]) throw new Error("The starting seat must be a player in this game");
        this.pendingTargeter = null;
        if (this.options.mulligans) this.currentStepIndex = StepIndex.OpeningHand;

        this.commander?.start();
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

        this.currentTurnPlayerID = this.options.startingSeat ?? 0;
        this.regularTurnPlayerID = this.currentTurnPlayerID;
        this.regularRound = 1;
        this.extraTurns.length = 0;
        this.turnNumber = 0;
        const begin = () => {
            this.requestTurn(this.currentTurnPlayer(), 0, []);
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
        this.passed.clear();
    }

    registerSpecialAction(action: SpecialAction, until?: { readonly player: Player; readonly step: StepIndex }): () => void {
        const { ability } = action;
        if (!ability.activatable || this.specialActions.has(ability))
            return () => {};

        ability.slate.CONTROLLER = [action.player];
        ability.setup();
        this.specialActions.set(ability, action);
        // 116.2c, 514.2: The effect sets the deadline. End-of-turn permissions expire at cleanup.
        const end = () => {
            stop();
            this.removeSpecialAction(ability);
        };
        const stop = until
            ? gameEventManager.onGamePerformed<GameEvent_StepStart>(GameEventType.StepStart, end, {
                once: true, matches: event => event.player === until.player && event.stepIndex === until.step,
            })
            : gameEventManager.onGamePerformed(GameEventType.Cleanup, end, { once: true });
        return end;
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
        return new GameEvent_TakeSpecialAction(`${player.name} · ${action.label}`, () => {
            const allowed = duringPayment ? playerActionManager.isPayingManaCost(player) && this.getManaPaymentActions(player).includes(action)
                : this.getSpecialActions(player).includes(action);
            if (game !== this || !allowed) return false;
            return afterSuccess(action.ability.payActivationCost(ManaCostAction.TakeSpecialAction, undefined, payment), () => {
                if (!duringPayment) this.notePriorityAction();
                action.ability.resolveActivation();
                action.onTake?.();
                return true;
            });
        });
    }

    private passPriority(player: Player): boolean {
        this.passed.add(player);
        if (this.remainingPlayers.some(seat => !this.passed.has(seat))) {
            this.priority = null;
            this.pendingPriority = this.turnOrder(player.id + 1)[0];
            return true;
        }

        // 117.4: A full round of passes resolves one object or ends the step.
        this.setPriority(null);
        this.passed.clear();
        if (this.stack.resolveTop(resolved => {
            this.openingPriorityRound = false;
            // A prevented zone change can leave the same spell on the stack.
            if (!resolved)
                this.autoAdvance = false;
            this.pendingPriority = this.turnOrder()[0];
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

        const declaring = this.declarationPlayer;
        this.declarationPlayer = null;
        if (this.currentStepIndex === StepIndex.DeclareBlockers && CombatManager.beginNextBlockerDeclaration(declaring))
            return true;
        step.confirm?.();
        if (CombatManager.declaredAnyAttackers) this.openingPriorityRound = false;
        // 508.2, 509.2: The turn player gets priority after combat declarations.
        this.pendingPriority = this.turnOrder()[0];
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
            || (this.declarationPlayer && (!this.confirmDeclaration() || this.declarationPlayer)))
            return false;

        this.setPriority(null);
        this.pendingPriority = null;
        this.passed.clear();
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
        let extra = this.extraTurns.pop();
        while (extra && extra.lossReason !== undefined) extra = this.extraTurns.pop();
        if (!extra) {
            const next = this.turnOrder(this.regularTurnPlayerID + 1)[0].id;
            const start = this.options.startingSeat ?? 0;
            const position = (seat: number) => (seat - start + this.players.length) % this.players.length;
            // Wrap at the original starting seat even when that player has left or skips a turn.
            if (position(next) <= position(this.regularTurnPlayerID)) this.regularRound++;
            this.regularTurnPlayerID = next;
        }
        this.requestTurn(extra ?? this.players[this.regularTurnPlayerID], number, firstActions);
    }

    private requestTurn(player: Player, number: number, firstActions: GameEvent[]) {
        this.currentStepIndex = StepIndex.BetweenTurns;
        gameEventManager.addEvent(new GameEvent_BeginTurn(player, () => {
            this.currentTurnPlayerID = player.id;
            this.turnNumber = number;
            gameEventManager.records.startTurn(player);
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
        if (player || index === StepIndex.Cleanup) step.onStart?.(player);
        if (!this.declarationPlayer && index !== StepIndex.Untap && index !== StepIndex.Cleanup)
            this.pendingPriority = this.turnOrder()[0];
        const announce = () => gameEventManager.addEvent(new GameEvent_StepStart(player, index));
        if (this.hasPendingResolutionChoice) gameEventManager.continueResolution(announce);
        else announce();
    }
    private endStep(index: StepIndex) {
        Step.all[index].onEnd?.(this.currentTurnPlayer());

        // 106.4
        for (const player of this.players) {
            player.clearMana();
        }
        gameEventManager.addEvent(new GameEvent_StepEnd(this.currentTurnPlayer(), index));
    }

    currentStep() {
        return Step.all[this.currentStepIndex];
    }

    checkState() {
        gameEventManager.performAllEvents();
    }

    private stateBasedActions() {
        const actions: GameEvent[] = [];
        // CR 800.4c: A later control change can uncover a departed default controller.
        for (const player of this.players) {
            if (player.lossReason !== undefined)
                actions.push(...player.battlefield.objects.map(card => new GameEvent_ChangeCardZone(card, this.exile)));
        }
        for (const player of this.remainingPlayers) {
            // CR 704.5a: Check life totals together with the other state-based actions.
            if (player.life <= 0)
                actions.push(new GameEvent_LoseGame(player, GameLossReason.LifeTotal));
            // CR 704.5b: Count attempts only since the last state-based check, even if the loss is prevented.
            if (player.attemptedDrawFromEmptyLibrary) {
                player.attemptedDrawFromEmptyLibrary = false;
                actions.push(new GameEvent_LoseGame(player, GameLossReason.EmptyLibrary));
            }
            // CR 704.5c: A player with ten or more poison counters loses the game.
            if ((countersOn(player).get(CounterKind.Poison) ?? 0) >= 10)
                actions.push(new GameEvent_LoseGame(player, GameLossReason.Poison));
            const commanderLoss = this.commander?.lossFor(player);
            if (commanderLoss) actions.push(commanderLoss);
            for (const permanent of player.battlefield.objects)
                permanent.checkState(actions);
        }

        for (const object of this.objectsToCease) {
            if (object.retired) this.objectsToCease.delete(object);
            else actions.push(new GameEvent_CeaseToExist(object));
        }

        // CR 704.5k: A tie for the newest world permanent puts all worlds into graveyards.
        const worlds = this.remainingPlayers.flatMap(player => player.battlefield.objects
            .filter(permanent => permanent.hasSupertype(CardSupertype.World)));
        if (worlds.length > 1) {
            const newestSequence = Math.max(...worlds.map(permanent => permanent.worldSinceSequence ?? 0));
            const newest = worlds.filter(permanent => permanent.worldSinceSequence === newestSequence);
            for (const permanent of worlds)
                if (newest.length !== 1 || newest[0] !== permanent)
                    actions.push(new GameEvent_ChangeCardZone(permanent, permanent.owner.graveyard));
        }
        // CR 101.4, 704.3, 704.5j: Make choices in turn order before committing the simultaneous actions.
        const returns = Map.groupBy(this.commander?.takeReturnChoices() ?? [], card => card.owner);
        const choices = this.turnOrder().flatMap(player => {
            const legends = [...Map.groupBy(player.battlefield.objects.filter(permanent =>
                permanent.hasSupertype(CardSupertype.Legendary)), permanent => permanent.name).values()]
                .filter(group => group.length > 1);
            return [...legends.map(group => ({ player, group })), ...(returns.get(player) ?? []).map(card => ({ player, card }))];
        });
        return { actions, choices };
    }

    private chooseStateActions(actions: GameEvent[],
        choices: readonly ({ player: Player; group: Permanent[] } | { player: Player; card: CardObject })[]) {
        const previous: PublicCardSelection[] = [];
        const choose = (index: number) => {
            if (index === choices.length) {
                gameEventManager.performSimultaneous(actions);
                return;
            }
            const choice = choices[index];
            if ("card" in choice) {
                const { card } = choice;
                this.commander.chooseReturn(card.card, card.zone, accepted => {
                    if (accepted) actions.push(new GameEvent_ChangeCardZone(card, this.commander.zone));
                    choose(index + 1);
                });
                return;
            }
            const { player, group } = choice;
            this.requestResolutionChoice({
                player, options: group, count: 1, presentation: CardChoicePresentation.SingleCardOnBoard,
                sourceName: "Legend rule", prompt: `Choose which ${group[0].name} to keep.`,
                visibility: CardChoiceVisibility.Public, earlierChoices: [...previous],
            }, ([kept]) => {
                if (kept) {
                    previous.push({ player, cards: [kept], label: "Keeps" });
                    for (const permanent of group)
                        if (permanent !== kept) actions.push(new GameEvent_ChangeCardZone(permanent, permanent.owner.graveyard));
                }
                choose(index + 1);
            });
        };
        choose(0);
    }

    private settleState(): boolean {
        if (this.stack.finishResolution())
            return true;

        // 502.4: The untap step has no priority check. Cleanup still checks under 514.3a.
        if (this.options && (this.currentStepIndex === StepIndex.Untap || this.currentStepIndex === StepIndex.OpeningHand))
            return false;

        const { actions, choices } = gameEventManager.effects.layers.withSnapshot(() => this.stateBasedActions());

        // 117.5 and 704.3: Repeat the checks before putting waiting triggers on the stack.
        if (choices.length) this.chooseStateActions(actions, choices);
        const handlingActions = choices.length > 0
            || (actions.length > 0 && (gameEventManager.performSimultaneous(actions) || this.hasPendingResolutionChoice));
        const triggersAdded = !handlingActions && !this.declarationPlayer && !this.hasPendingPlayerInput
            && this.stack.putWaitingTriggersOnStack();
        if (this.options && this.currentStepIndex === StepIndex.Cleanup && (handlingActions || triggersAdded))
            this.cleanupNeedsPriority = true;
        if (handlingActions || triggersAdded)
            return true;

        if (this.stack.isResolving)
            return false;

        if (this.pendingPriority || this.cleanupNeedsPriority) {
            const player = this.pendingPriority ?? this.turnOrder()[0];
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
