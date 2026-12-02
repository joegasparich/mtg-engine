import { enclosingSubgameBoard } from "./subgameBoard";
import { frameLayers,loadCardFace } from "./cardFace";
import { setCardText } from "./cardSymbols";
import { GameRecordType,type ZoneChanged } from "@engine/events/GameRecord";
import * as PIXI from "pixi.js";

import { TargetType,type ActionTarget } from "@engine/actions";
import { CardObject,Permanent,Spell,type StackAbility } from "@engine/GameObject";
import { canSeeCard } from "@engine/PlayerObservation";
import { ActionKind } from "@engine/PlayerDecision";
import { actionMenu,advanceGame,canRequestEndTurn,continueEndTurn,humanHasDecision,requestEndTurn,viewingPlayer } from "./playerInput";
import type { GameEvent_CeaseToExist } from "@engine/events/GameEvent_CeaseToExist";
import { GameEvent_StartTargeting } from "@engine/events/GameEvent_StartTargeting";
import { ResolutionChoiceKind,type GameEvent_SubmitResolutionChoice,type GameEvent_RequestResolutionChoice } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { Zone, ZoneKind } from "@engine/Zone";
import { Step,StepIndex } from "@engine/Step";
import { removeCustomContextMenu } from "@ui/contextMenu";
import { createManaPoolDisplay } from "@ui/manaPool";
import { createDecisionUsageCounter,createPlayerStatus } from "@ui/playerStatus";
import { createTableChatPanel } from "@ui/tableChatPanel";
import type { DecisionExplanation } from "~/ai/decisionModel.mjs";
import type { createAIControls } from "@ui/decisionModelControl";
import { createAutoPassControls } from "@ui/autoPassControl";
import { createTestingCheckbox } from "@ui/testingCheckbox";
import { UITargeter } from "@ui/UITargeter";
import UICard,{ type CardAppearance,cardAppearance } from "@ui/UICard";
import uiEventManager,{ UIEvent_CardClicked } from "@ui/UIEventManager";
import { UICombat } from "@ui/UICombat";
import { UICardPiles,elementPosition } from "@ui/UICardPiles";
import { UICoinFlip } from "@ui/UICoinFlip";
import { UIPlayer } from "@ui/UIPlayer";
import { UIResolutionChoice } from "@ui/UIResolutionChoice";
import { UIStack } from "@ui/UIStack";
import { UIZone } from "@ui/UIZone";
import { AnimationQueue,atPlayback,type BoardAnimation } from "./animationQueue";
import { BoardAnimations } from "./boardAnimations";
import { REVEAL_TRAVEL_MS,type CardRevealAnimation } from "./cardRevealAnimation";
import { autobind } from "@utility/typeUtility";

export const pixi = new PIXI.Application();

export async function initRenderer() {
    await pixi.init({
        background: '#102a30',
        antialias: true,
        autoDensity: true,
        resolution: window.devicePixelRatio || 1,
        resizeTo: window,
    });
    pixi.canvas.addEventListener('contextmenu', event => event.preventDefault());
    document.body.appendChild(pixi.canvas);
    pixi.stage.eventMode = 'static';
    pixi.stage.hitArea = pixi.screen;
}

function bottomSeat(seat: number) { return seat === 0 || seat === 3; }
function rightSeat(seat: number) { return seat >= 2; }

export default class UIRoot extends PIXI.Container {
    showOpponentHand = false;
    players: UIPlayer[] = [];
    playerToUIPlayer = new Map<Player, UIPlayer>();
    uiPlayerToPlayer = new Map<UIPlayer, Player>();
    cardToUICard = new Map<number, UICard>();

    private readonly motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    readonly animations = new AnimationQueue(() => this.motionPreference.matches);
    readonly coinFlip = new UICoinFlip();
    private readonly boardAnimations = new BoardAnimations(this);
    private readonly playerStatuses = new Map<Player, ReturnType<typeof createPlayerStatus> & { aiControls: HTMLElement }>();
    private readonly zones = new Map<Zone, UIZone<PIXI.Container>>();
    private readonly stack: UIStack;
    private readonly turnTint = new PIXI.Sprite(PIXI.Texture.WHITE);
    private readonly phaseLabel = new PIXI.Text({
        style: { fontFamily: "system-ui", fontWeight: "600", fill: 0xc1dfd9 },
    });
    private readonly battlefieldLayer = new PIXI.RenderLayer();
    readonly cardOverlay = new PIXI.RenderLayer();
    readonly combat: UICombat;
    private resolutionChoice?: UIResolutionChoice;
    private targetPicker?: UITargeter;
    private readonly selectionStatus = document.createElement('p');
    private readonly usageCounter = createDecisionUsageCounter();
    private readonly lifeTotalsPanel = document.createElement('aside');
    private readonly turnCount = document.createElement('span');
    private readonly matchStatus = document.createElement('aside');
    private readonly topRight = document.createElement('div');
    private readonly devControls = document.createElement('div');
    private readonly cardPiles = new UICardPiles();
    private readonly turnControls = document.createElement('footer');
    private readonly boardSideControls = document.createElement('div');
    private readonly specialActionControls = document.createElement('div');
    private visibleSpecialActions: ReturnType<typeof actionMenu>["options"] = [];

    get cardSelection() {
        return this.resolutionChoice ? this.resolutionChoice.cardSelection : this.targetPicker ? this.targetPicker.cardSelection : this.combat.cardSelection;
    }

    mousePos = new PIXI.Point();

    static init(controls: ReturnType<typeof createAIControls>) {
        uiRoot = new UIRoot(controls);
    }

    constructor(aiControls: ReturnType<typeof createAIControls>) {
        super();
        const four = game.players.length > 2;

        this.turnTint.tint = 0x8dd1c6;
        this.turnTint.alpha = 0.06;
        this.turnTint.visible = false;
        this.turnTint.eventMode = 'none';
        this.phaseLabel.anchor.set(0.5);
        this.phaseLabel.alpha = 0.16;
        this.phaseLabel.eventMode = 'none';
        this.cardOverlay.eventMode = 'none';
        pixi.stage.addChild(this.turnTint, this.phaseLabel, this.battlefieldLayer);
        gameEventManager.records.onBatch(records => this.boardAnimations.batch(records));
        gameEventManager.onPerformed(GameEventType.All, () => this.cardPiles.refreshRevealedLibraries());
        gameEventManager.effects.onApplied(source => this.boardAnimations.source(source));
        pixi.ticker.add(ticker => this.animations.advance(ticker.deltaMS));
        pixi.renderer.on('resize', this.layoutBoard);
        this.combat = new UICombat(this);
        this.stack = new UIStack(game.stack, this, apply => this.animations.enqueue(atPlayback(apply)), size => {
            if (!four) return;
            if (!size) {
                this.lifeTotalsPanel.style.translate = '';
                return;
            }
            const gap = 12;
            const x = size.width / 2 + gap;
            this.lifeTotalsPanel.style.translate = x + this.lifeTotalsPanel.offsetWidth + gap <= pixi.screen.width / 2
                ? `${x}px -50%` : `-50% ${size.height / 2 + gap}px`;
        });
        this.zones.set(game.stack, this.stack);
        const removeCard = ({ object, zone }: Pick<GameEvent_CeaseToExist, "object" | "zone">) => {
            const updatePile = this.cardPiles.capturePile(zone, object.owner);
            this.animations.enqueue(atPlayback(() => {
                const view = this.getCardView(object);
                if (view) {
                    (view.battlefieldGroup?.battlefield ?? this.zones.get(zone))?.removeCard(view);
                    this.cardToUICard.delete(object.card.id);
                    view.destroy({ children: true });
                }
                updatePile();
            }));
        };
        gameEventManager.onGamePerformed<GameEvent_CeaseToExist>(GameEventType.CeaseToExist, removeCard);
        gameEventManager.records.on(GameRecordType.ObjectLeftGame, removeCard);
        pixi.stage.addChild(this.stack, this.boardAnimations.layer, this.cardOverlay);
        this.setupCardSelectionKeyboard();

        this.lifeTotalsPanel.className = 'life-totals';
        this.lifeTotalsPanel.setAttribute('aria-label', 'Player status');
        this.turnCount.className = 'turn-count';
        this.lifeTotalsPanel.append(this.turnCount);
        this.boardSideControls.className = 'board-side-controls';
        this.boardSideControls.append(this.lifeTotalsPanel, this.cardPiles.addPile(game.exile, 'Exile'));
        document.body.append(this.boardSideControls);
        this.matchStatus.className = 'match-status';
        this.matchStatus.append(this.usageCounter.element);
        this.topRight.className = 'table-top-right';
        this.topRight.append(this.matchStatus);
        document.body.append(this.topRight);

        const autoPass = this.viewingPlayer && createAutoPassControls(this.viewingPlayer, () => game.checkState());
        const devControls = this.devControls;
        devControls.className = 'testing-controls';
        devControls.append(
            createTestingCheckbox('Infinite mana (testing)', game, 'infiniteMana', () => {
                this.syncSpecialActions();
                this.cardPiles.refreshCommanders();
            }),
            ...aiControls.labels,
            ...(autoPass ? [autoPass.smartLabel] : []),
            createTestingCheckbox(this.viewingPlayer ? "Show opponents’ hands (testing)" : "Show bot hands (testing)", this, "showOpponentHand"),
            createTestingCheckbox('Manual graveyard ordering', gameEventManager, 'manualGraveyardOrdering'),
        );
        const mode = document.createElement("button");
        mode.textContent = "New game";
        mode.onclick = () => location.reload();
        mode.className = "new-match";
        if (!enclosingSubgameBoard()) devControls.append(mode);
        document.body.classList.toggle("four-player", four);
        document.body.append(devControls);

        gameEventManager.onPerformed(GameEventType.StartTargeting, (event: GameEvent_StartTargeting) => this.animations.enqueue(atPlayback(() => {
            const request = event.targeter;
            if (!humanHasDecision() || game.pendingTargeter !== request)
                return;

            removeCustomContextMenu();
            const picker = this.targetPicker = new UITargeter(this, request, () => {
                this.targetPicker = undefined;
                this.cardPiles.closeTargeting();
                queueMicrotask(syncTurnControls);
                this.stack.layout();
                this.syncSpecialActions();
            });
            this.stack.layout();
            if (request.zone === ZoneKind.Graveyard) {
                this.cardPiles.openForTargeting(picker);
                return;
            }
            this.focusCardSelection();
        })));

        gameEventManager.onPerformed(GameEventType.RequestResolutionChoice, (event: GameEvent_RequestResolutionChoice) => {
            if (event.chooser !== this.viewingPlayer) return;
            const decision = game.currentDecision(event.chooser);
            if (!decision || !("choiceKind" in decision)) return;
            // Board selections use the positions reached by the preceding animations.
            this.animations.enqueue(atPlayback(() => {
                if (game.currentDecision(event.chooser)?.id !== decision.id) return;
                removeCustomContextMenu();
                this.resolutionChoice?.close();
                document.body.classList.add('resolving-choice');
                this.selectionStatus.textContent = '';
                this.resolutionChoice = new UIResolutionChoice(this, decision,
                    event.choice.kind === ResolutionChoiceKind.Card ? event.choice : undefined);
                this.resolutionChoice.open();
            }));
        });
        gameEventManager.onPerformed(GameEventType.SubmitResolutionChoice, (event: GameEvent_SubmitResolutionChoice) => {
            if (event.chooser !== this.viewingPlayer) return;
            this.resolutionChoice?.close();
            this.resolutionChoice = undefined;
            this.selectionStatus.textContent = '';
            document.body.classList.remove('resolving-choice');
        });

        this.turnControls.className = 'turn-controls';
        this.turnControls.setAttribute('aria-label', 'Turn controls');
        const turnLabel = document.createElement('strong');
        const currentStepLabel = document.createElement('span');
        const targetPrompt = document.createElement('span');
        const advanceButton = document.createElement('button');
        advanceButton.textContent = 'Pass';
        advanceButton.setAttribute('aria-label', 'Pass priority');
        advanceButton.addEventListener('click', advanceGame);
        const endTurnButton = document.createElement('button');
        endTurnButton.textContent = 'End';
        endTurnButton.setAttribute('aria-label', 'End turn');
        endTurnButton.addEventListener('click', requestEndTurn);
        const turnInfo = document.createElement('div');
        turnInfo.className = 'turn-info';
        turnInfo.append(turnLabel, currentStepLabel);
        const turnActions = document.createElement('div');
        turnActions.className = 'turn-actions';
        if (autoPass) {
            turnActions.append(advanceButton, endTurnButton, autoPass.skipLabel, targetPrompt);
            this.turnControls.append(turnInfo, turnActions);
            document.body.append(this.turnControls);
            pixi.ticker.add(continueEndTurn);
        }
        this.specialActionControls.className = 'turn-control special-action-controls';
        this.specialActionControls.setAttribute('aria-label', 'Special actions');
        this.boardSideControls.append(this.specialActionControls);
        let previousViewer: Player | null;
        gameEventManager.onPerformed(GameEventType.All, () => {
            const viewer = this.viewingPlayer;
            if (viewer !== previousViewer) {
                previousViewer = viewer;
                removeCustomContextMenu();
                this.announceCardSelection();
            }
            this.syncSpecialActions();
            this.cardPiles.refreshCommanders();
        });

        let gameWithVisibleResult: typeof game;
        const syncTurnControls = () => {
            const turn = game.currentTurnPlayer();
            this.turnTint.visible = !!turn && !!game.options && !game.isOver && game.currentStepIndex >= StepIndex.Untap;
            this.turnTint.anchor.y = bottomSeat(turn?.id) ? 0 : 1;
            this.turnTint.x = rightSeat(turn?.id) ? pixi.screen.width / 2 : 0;
            this.phaseLabel.text = this.turnTint.visible ? Step.toStringPhase(Step.phaseIndex(game.currentStepIndex)) : "";
            this.turnCount.textContent = game.currentStepIndex >= StepIndex.Untap ? `Turn ${game.turnNumber + 1}` : "";
            if (game.isOver) {
                if (game.players.length <= 2 || gameWithVisibleResult === game) {
                    const winner = game.winner;
                    turnLabel.textContent = winner ? (winner === this.viewingPlayer ? "You win" : `${winner.name} wins`) : "Draw";
                    if (!autoPass && !turnLabel.isConnected) this.matchStatus.prepend(turnLabel);
                }
            } else if (game.currentStepIndex === StepIndex.OpeningHand) {
                turnLabel.textContent = "Opening hand";
            } else if (turn) {
                turnLabel.textContent = turn === this.viewingPlayer ? "Your turn" : `${turn.name}’s turn`;
            } else {
                turnLabel.textContent = "Finishing turn";
            }
            currentStepLabel.textContent = game.isOver || game.currentStepIndex === StepIndex.OpeningHand ? "" : Step.toString(game.currentStepIndex);
            const human = humanHasDecision();
            const targeting = human && game.pendingTargeter;
            targetPrompt.textContent = targeting?.required
                ? `Choose ${targeting.count === 1 ? "a target" : `${targeting.count} targets`}` : "";
            advanceButton.hidden = !human || game.hasPendingPlayerInput || !!game.declarationPlayer;
            endTurnButton.hidden = !canRequestEndTurn() || !!game.declarationPlayer;
        };
        gameEventManager.records.on(GameRecordType.PlayerLost, () => {
            removeCustomContextMenu();
            if (!humanHasDecision()) {
                this.targetPicker?.remove();
                this.resolutionChoice?.close();
                this.resolutionChoice = undefined;
                document.body.classList.remove("resolving-choice");
            }
            syncTurnControls();
            if (game.isOver && game.players.length > 2) {
                const finishedGame = game;
                this.animations.enqueue(atPlayback(() => {
                    if (game !== finishedGame) return;
                    gameWithVisibleResult = finishedGame;
                    syncTurnControls();
                }));
            }
        }, { acrossGames: true });
        gameEventManager.records.on(GameRecordType.TurnStarted, syncTurnControls, { acrossGames: true });
        gameEventManager.onPerformed(GameEventType.PriorityChanged, () => {
            removeCustomContextMenu();
            syncTurnControls();
        });
        gameEventManager.onPerformed(GameEventType.RequestResolutionChoice, syncTurnControls);
        gameEventManager.onPerformed(GameEventType.SubmitResolutionChoice, syncTurnControls);
        gameEventManager.onPerformed(GameEventType.RequestCombatDamageChoice, () => {
            removeCustomContextMenu();
            syncTurnControls();
        });
        gameEventManager.onPerformed(GameEventType.SubmitCombatDamageChoice, syncTurnControls);
        gameEventManager.records.on(GameRecordType.ZoneChanged, syncTurnControls, { acrossGames: true });
        gameEventManager.onPerformed(GameEventType.StackAbilityChanged, syncTurnControls);
        gameEventManager.onPerformed(GameEventType.StartTargeting, syncTurnControls);
        gameEventManager.onPerformed(GameEventType.StepStart, () => {
            this.announceCardSelection();
            syncTurnControls();
        });
        gameEventManager.onPerformed(GameEventType.StepEnd, removeCustomContextMenu);

        pixi.stage.addEventListener('pointermove', (e) => this.mousePos.copyFrom(e.global));
    }

    handleCardClick(object: CardObject) {
        if (!humanHasDecision()) return;
        if (this.cardSelection?.toggle(object)) {
            this.announceCardSelection();
            return;
        }
        if (!this.resolutionChoice && (this.targetPicker || !this.combat.handleBlockerClick(object)))
            uiEventManager.fire(new UIEvent_CardClicked(object));
    }

    focusCardSelection() {
        if (this.cardSelection?.focusedCard) pixi.canvas.focus();
        else this.targetPicker?.focusControls();
        this.announceCardSelection();
    }

    private setupCardSelectionKeyboard() {
        const canvas = pixi.canvas;
        let handledSpace = false;
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-label', 'Game board. Use arrow keys and Space when choosing cards.');
        this.selectionStatus.className = 'visually-hidden';
        this.selectionStatus.setAttribute('role', 'status');
        document.body.append(this.selectionStatus);

        canvas.addEventListener('focus', () => this.announceCardSelection());
        canvas.addEventListener('blur', () => { handledSpace = false; });
        canvas.addEventListener('keydown', event => {
            const selection = this.cardSelection;
            if (!selection)
                return;

            if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
                selection.moveFocus(1);
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
                selection.moveFocus(-1);
            else if (event.key === ' ' || event.key === 'Enter') {
                if (!event.repeat) {
                    handledSpace = event.key === ' ';
                    selection.toggle(selection.focusedCard);
                }
            } else {
                return;
            }
            event.preventDefault();
            this.announceCardSelection();
        });
        canvas.addEventListener('keyup', event => {
            if (event.key === ' ' && (handledSpace || this.cardSelection)) {
                handledSpace = false;
                event.stopPropagation();
            }
        });
    }

    private announceCardSelection() {
        const selection = this.cardSelection;
        const card = selection?.focusedCard;
        if (!card) {
            this.selectionStatus.textContent = '';
            return;
        }
        const label = this.resolutionChoice?.labelFor(card) ?? (canSeeCard(game, this.viewingPlayer, card) ? card.displayName : "Hidden card");
        const tapped = card instanceof Permanent && card.tapped ? ', tapped' : '';
        this.selectionStatus.textContent = label + tapped + (selection.stateFor(card) === 'selected' ? ', selected' : '');
    }

    private syncSpecialActions() {
        const actions = actionMenu()?.options.filter(option => option.kind === ActionKind.Special) ?? [];
        const previous = this.visibleSpecialActions;
        this.visibleSpecialActions = actions;
        if (actions.length === previous.length && actions.every((action, i) =>
            action.source === previous[i].source && action.label === previous[i].label)) return;
        this.specialActionControls.replaceChildren(...actions.map((action, index) => {
            const button = document.createElement('button');
            setCardText(button, action.label);
            button.addEventListener('click', () => this.visibleSpecialActions[index]?.select());
            return button;
        }));
    }

    addTableChat(personalities: Parameters<typeof createTableChatPanel>[0]) {
        const { panel, onMessage } = createTableChatPanel(personalities);
        this.topRight.append(panel);
        return { onMessage, recordUsage: this.usageCounter.recordUsage };
    }

    addBotPause() {
        let pause: ReturnType<typeof Promise.withResolvers<void>> | undefined;
        const waitForResume = (): Promise<void> | undefined => pause?.promise.then(waitForResume);
        const button = document.createElement('button');
        button.textContent = 'Pause game';
        button.addEventListener('click', () => {
            if (pause) {
                pause.resolve();
                pause = undefined;
            } else pause = Promise.withResolvers<void>();
            button.textContent = pause ? 'Resume game' : 'Pause game';
        });
        this.devControls.prepend(button);
        return { get paused() { return !!pause; }, waitForResume };
    }

    addAIStatus(seat: Player, retry: () => void) {
        const status = document.createElement("div");
        status.setAttribute("role", "status");
        status.hidden = true;
        const button = document.createElement("button");
        button.textContent = `Retry ${seat.name}’s decision`;
        button.hidden = true;
        button.onclick = retry;
        const explanations = document.createElement("details");
        explanations.hidden = true;
        const summary = document.createElement("summary");
        summary.textContent = "AI explanations (testing)";
        const list = document.createElement("ol");
        list.className = "ai-explanations";
        explanations.append(summary, list);
        const onExplanation = (entry: DecisionExplanation) => {
            const row = document.createElement("li");
            const choice = document.createElement("strong");
            choice.textContent = [`Turn ${entry.turn}`, entry.step, entry.source, entry.prompt, entry.choice].filter(Boolean).join(" · ");
            row.append(choice, document.createElement("br"), entry.reason);
            list.prepend(row);
            explanations.hidden = false;
        };
        const scratchpad = document.createElement("details");
        const scratchpadSummary = document.createElement("summary");
        scratchpadSummary.textContent = "AI scratchpad (testing)";
        const plan = document.createElement("p");
        plan.className = "ai-scratchpad";
        const onScratchpadChange = (notes: string) => {
            plan.textContent = notes || "No plan recorded.";
        };
        onScratchpadChange("");
        scratchpad.append(scratchpadSummary, plan);
        this.playerStatuses.get(seat).aiControls.append(explanations, scratchpad, status, button);
        const setStatus = (message: string, failed: boolean) => {
            status.textContent = failed ? message : "";
            status.hidden = !failed;
            button.hidden = !failed;
        };
        return { status: setStatus, recordUsage: this.usageCounter.recordUsage, onExplanation, onScratchpadChange };
    }

    onPlayerAdded(player: Player) {
        const bottom = bottomSeat(player.id);
        const uiPlayer = new UIPlayer(player, new PIXI.Point(), bottom ? 0 : 180);
        pixi.stage.addChildAt(uiPlayer, pixi.stage.getChildIndex(this.stack));
        this.battlefieldLayer.attach(uiPlayer.battlefield);
        this.zones.set(player.hand, uiPlayer.hand);
        this.zones.set(player.battlefield, uiPlayer.battlefield);
        this.players.push(uiPlayer);
        uiPlayer.handArea.addChildAt(createManaPoolDisplay(player, uiPlayer.angle), 0);
        this.playerToUIPlayer.set(player, uiPlayer);
        this.uiPlayerToPlayer.set(uiPlayer, player);
        const status = createPlayerStatus(player, apply => {
            if (game.dealingOpeningHands) apply();
            else this.animations.enqueue(atPlayback(apply));
        });
        const seat = document.createElement('div');
        seat.className = `seat-controls ${bottom ? "bottom" : "top"} ${rightSeat(player.id) ? "right-seat" : ""}`;
        const aiControls = document.createElement('div');
        aiControls.className = 'seat-ai-controls';
        this.playerStatuses.set(player, { ...status, aiControls });

        const piles = document.createElement('div');
        piles.className = 'player-piles';
        piles.setAttribute('role', 'group');
        piles.setAttribute('aria-label', `${player.name}’s piles`);
        piles.append(this.cardPiles.addPile(player.library, `${player.name}’s library`));
        if (game.commander)
            piles.append(this.cardPiles.addPile(game.commander.zone, `${player.name}’s command zone`, player));
        piles.append(this.cardPiles.addPile(player.graveyard, `${player.name}’s graveyard`));
        if (bottom) seat.append(aiControls, piles);
        else seat.append(piles, aiControls);
        document.body.append(seat);
        this.lifeTotalsPanel.append(status.element);
        this.layoutBoard();
    }

    get viewingPlayer() {
        return viewingPlayer();
    }

    @autobind
    private layoutBoard() {
        const { width, height } = pixi.screen;
        const four = game.players.length > 2;
        this.turnTint.setSize(four ? width / 2 : width, height / 2);
        this.turnTint.x = rightSeat(game.currentTurnPlayer()?.id) ? width / 2 : 0;
        this.turnTint.y = height / 2;
        this.phaseLabel.position.set(width / 2, height / 2 - 76);
        this.phaseLabel.style.fontSize = four ? Math.max(22, Math.min(72, width * 0.065, height * 0.09))
            : Math.max(16, Math.min(36, width * 0.05, height * 0.06));
        for (const player of this.players) player.layoutSeat(width, height, four, this.turnControls.offsetHeight);
        this.stack.layout();
        this.targetPicker?.layoutPreview();
    }

    playerStatusPosition(player: Player) {
        const status = this.playerStatuses.get(player);
        if (status) return elementPosition(status.element);
    }

    showPlayerImpact(player: Player, text: string) {
        const life = this.playerStatuses.get(player)?.life;
        if (!life) return;
        life.textContent = text;
        life.classList.add("taking-damage");
        return () => life.classList.remove("taking-damage");
    }

    stackAbilityPosition(ability?: StackAbility) { return this.stack.abilityPosition(ability); }

    previewTargets(source: CardObject, targets: readonly ActionTarget[]) {
        return this.boardAnimations.previewTargets(source, targets);
    }

    showCopy(copy: CardObject, appearance: CardAppearance) {
        this.stack.addCard(this.createCardView(copy, appearance));
    }

    zoneAnimation(event: ZoneChanged, reveal?: CardRevealAnimation): BoardAnimation {
        const { newObject, newZone, oldObject, oldZone } = event;
        if (!oldZone && newZone.kind === ZoneKind.Library)
            return atPlayback(this.cardPiles.capturePile(newZone));
        const appearance = cardAppearance(newObject, newZone.kind);
        const departure = cardAppearance(oldObject, oldZone?.kind);
        const leavePile = this.cardPiles.capturePile(oldZone, oldObject.owner);
        const enterPile = this.cardPiles.capturePile(newZone, newObject.owner);
        const attachedTo = newObject instanceof Permanent ? newObject.attachedTo : undefined;
        const readableSpell = newZone.kind === ZoneKind.Stack && newObject instanceof Spell && !newObject.isPermanent;
        const travelMS = 550;
        const readMS = 1600;
        let ready = !readableSpell;
        if (readableSpell) {
            void loadCardFace(appearance.face, frameLayers(appearance.face, appearance.state, newObject.card.kind))
                .finally(() => { ready = true; });
        }
        let duration = 250;
        if (oldZone?.kind === ZoneKind.Library && newZone.kind === ZoneKind.Hand) duration = 110;
        if (reveal) duration = REVEAL_TRAVEL_MS;
        if (readableSpell) duration = travelMS + readMS;
        return { duration, reducedDuration: readableSpell ? readMS : 0, ready: () => ready, start: reduced => {
            let view = this.getCardView(oldObject);
            const source = view?.battlefieldGroup?.battlefield ?? this.zones.get(oldZone);
            const host = this.getCardView(attachedTo)?.battlefieldGroup;
            const destination = this.zones.get(newZone);
            const transform = reveal?.transform
                ?? (view?.parent ? view.getGlobalTransform() : this.pileTransform(oldZone, oldObject.owner));
            const origin = transform && new PIXI.Point(transform.tx, transform.ty);
            if (origin) this.boardAnimations.remember(oldObject, origin);
            if (view?.parent && source) source.removeCard(view);
            leavePile();

            if (destination) {
                if (view) view.setObject(newObject, appearance);
                else view = this.createCardView(newObject, appearance);
                if (host) {
                    host.addCard(view);
                    if (origin) host.toLocal(origin, undefined, view.position);
                } else destination.addCard(view, origin);
                if (newZone !== game.stack) view.battlefieldDrop = undefined;
                const place = view.moveIntoPlace(transform);
                const move = reveal?.follow(view, place) ?? place;
                if (!readableSpell) return move;
                return progress => move(reduced ? 1 : Math.min(1, progress * duration / travelMS));
            }

            const pile = this.pileTransform(newZone, newObject.owner);
            if (!transform || !pile) {
                reveal?.finish();
                view?.setObject(newObject, appearance);
                enterPile();
                return;
            }
            // A card can travel directly between piles without ever having had a board view.
            view ??= this.createCardView(oldObject, departure);
            this.boardAnimations.layer.addChild(view);
            const move = view.moveToPile(transform, pile, () => {
                view.setObject(newObject, appearance);
                enterPile();
            });
            return reveal?.follow(view, move) ?? move;
        } };
    }

    getCardView(object?: CardObject): UICard | undefined {
        const view = object && this.cardToUICard.get(object.card.id);
        return view?.object === object ? view : undefined;
    }

    get targetingBoardOnly() {
        return !!this.targetPicker && !(this.targetPicker.request.targetType & TargetType.Spell);
    }

    pileTransform(zone?: Zone, owner?: Player) { return this.cardPiles.pileTransform(zone, owner); }

    zonePosition(zone?: Zone, owner?: Player) {
        const transform = this.pileTransform(zone, owner);
        if (transform) return new PIXI.Point(transform.tx, transform.ty);
    }

    getPileCardPosition(card: CardObject) { return this.cardPiles.cardPosition(card); }

    private createCardView(object: CardObject, appearance: CardAppearance) {
        const view = new UICard(object, appearance);
        this.cardToUICard.set(view.card.id, view);
        return view;
    }
}

export let uiRoot: UIRoot;
