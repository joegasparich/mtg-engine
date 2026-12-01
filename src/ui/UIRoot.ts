import { setCardText } from "./cardSymbols";
import { GameRecordType,type ZoneChanged } from "@engine/events/GameRecord";
import * as PIXI from "pixi.js";

import { TargetType } from "@engine/actions";
import { CardObject,Permanent,type StackAbility } from "@engine/GameObject";
import { canSeeCard } from "@engine/PlayerObservation";
import { ActionKind } from "@engine/PlayerDecision";
import { actionMenu,advanceGame,humanHasDecision,viewingPlayer } from "./playerInput";
import type { GameEvent_CeaseToExist } from "@engine/events/GameEvent_CeaseToExist";
import { GameEvent_StartTargeting } from "@engine/events/GameEvent_StartTargeting";
import { ResolutionChoiceKind,type GameEvent_RequestResolutionChoice } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { Zone, ZoneKind } from "@engine/Zone";
import { Step } from "@engine/Step";
import { removeCustomContextMenu } from "@ui/contextMenu";
import DOMButton from "@ui/dom/DOMButton";
import DOMLabel from "@ui/dom/DOMLabel";
import { formatManaPool } from "@ui/manaPool";
import { createPlayerStatusLabel } from "@ui/playerStatus";
import { createTestingCheckbox } from "@ui/testingCheckbox";
import { UITargeter } from "@ui/UITargeter";
import UICard,{ type CardAppearance,cardAppearance } from "@ui/UICard";
import uiEventManager,{ UIEvent_CardClicked } from "@ui/UIEventManager";
import { UICombat } from "@ui/UICombat";
import { UICardPiles,elementPosition } from "@ui/UICardPiles";
import { UIPlayer } from "@ui/UIPlayer";
import { UIResolutionChoice } from "@ui/UIResolutionChoice";
import { UIStack } from "@ui/UIStack";
import { UIZone } from "@ui/UIZone";
import { AnimationQueue,atPlayback,type BoardAnimation } from "./animationQueue";
import { BoardAnimations } from "./boardAnimations";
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

const playerRotations = [
    0,
    180
];

export default class UIRoot extends PIXI.Container {
    showOpponentHand = false;
    players: UIPlayer[] = [];
    playerToUIPlayer = new Map<Player, UIPlayer>();
    uiPlayerToPlayer = new Map<UIPlayer, Player>();
    cardToUICard = new Map<number, UICard>();

    private readonly motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    readonly animations = new AnimationQueue(() => this.motionPreference.matches);
    private readonly boardAnimations = new BoardAnimations(this);
    private readonly statusLabels = new Map<Player, HTMLElement>();
    private readonly zones = new Map<Zone, UIZone<PIXI.Container>>();
    private readonly stack: UIStack;
    readonly cardOverlay = new PIXI.RenderLayer();
    readonly combat: UICombat;
    private resolutionChoice?: UIResolutionChoice;
    private targetPicker?: UITargeter;
    private readonly selectionStatus = document.createElement('p');
    private readonly lifeTotalsPanel = document.createElement('aside');
    private readonly revealedCards = document.createElement("div");
    private readonly manaPool = document.createElement('div');
    private readonly cardPiles = new UICardPiles();
    private readonly specialActionControls = document.createElement('div');
    private visibleSpecialActions: ReturnType<typeof actionMenu>["options"] = [];

    get cardSelection() {
        return this.resolutionChoice ? this.resolutionChoice.cardSelection : this.targetPicker ? this.targetPicker.cardSelection : this.combat.cardSelection;
    }

    mousePos = new PIXI.Point();

    static init() {
        uiRoot = new UIRoot();
    }

    constructor() {
        super();

        this.cardOverlay.eventMode = 'none';
        pixi.stage.addChild(this.cardOverlay);
        gameEventManager.records.onBatch(records => this.boardAnimations.batch(records));
        gameEventManager.effects.onApplied(source => this.boardAnimations.source(source));
        pixi.ticker.add(ticker => this.animations.advance(ticker.deltaMS));
        // Choice hit areas must match the displayed board, especially for physical board choices.
        const finishPlayback = () => this.animations.finish();
        for (const type of [GameEventType.StartTargeting, GameEventType.RequestResolutionChoice, GameEventType.RequestCombatDamageChoice])
            gameEventManager.onPerformed(type, finishPlayback);
        pixi.renderer.on('resize', this.layoutBoard);
        this.combat = new UICombat(this);
        this.stack = new UIStack(game.stack, this, apply => this.animations.enqueue(atPlayback(apply)));
        this.zones.set(game.stack, this.stack);
        gameEventManager.onPerformed(GameEventType.CeaseToExist, ({ object, zone }: GameEvent_CeaseToExist) => {
            const updatePile = this.cardPiles.capturePile(zone);
            this.animations.enqueue(atPlayback(() => {
                const view = this.getCardView(object);
                if (view) {
                    this.zones.get(zone)?.removeCard(view);
                    this.cardToUICard.delete(object.card.id);
                    view.destroy({ children: true });
                }
                updatePile();
            }));
        });
        pixi.stage.addChild(this.stack, this.boardAnimations.layer);
        this.setupCardSelectionKeyboard();

        this.lifeTotalsPanel.className = 'life-totals';
        this.lifeTotalsPanel.setAttribute('aria-label', 'Player status');
        this.manaPool.className = 'mana-pool';
        this.manaPool.setAttribute('role', 'status');
        const perspective = document.createElement('strong');
        perspective.setAttribute('role', 'status');
        this.lifeTotalsPanel.append(perspective);
        document.body.append(this.cardPiles.addPile(game.exile, 'Exile'));
        this.revealedCards.setAttribute("role", "status");
        this.lifeTotalsPanel.append(this.manaPool, this.revealedCards);
        document.body.append(this.lifeTotalsPanel);

        const devControls = document.createElement('div');
        devControls.className = 'testing-controls';
        devControls.append(
            createTestingCheckbox('Infinite mana (testing)', game, 'infiniteMana', () => {
                this.syncSpecialActions();
            }),
            createTestingCheckbox('Auto-pass priority (testing)', game, 'autoPassPriority', () => game.checkState()),
            createTestingCheckbox("Show opponent’s hand (testing)", this, "showOpponentHand"),
            createTestingCheckbox('Manual graveyard ordering', gameEventManager, 'manualGraveyardOrdering'),
        );
        document.body.append(devControls);

        gameEventManager.onPerformed(GameEventType.StartTargeting, (event: GameEvent_StartTargeting) => {
            const request = event.targeter;
            if (!humanHasDecision() || game.pendingTargeter !== request)
                return;

            removeCustomContextMenu();
            const picker = this.targetPicker = new UITargeter(this, request, () => {
                this.targetPicker = undefined;
                this.cardPiles.closeTargeting();
                this.stack.layout();
                this.syncSpecialActions();
            });
            this.stack.layout();
            if (request.zone === ZoneKind.Graveyard) {
                this.cardPiles.openForTargeting(picker);
                return;
            }
            this.focusCardSelection();
        });

        gameEventManager.onPerformed(GameEventType.RequestResolutionChoice, (event: GameEvent_RequestResolutionChoice) => {
            if (!humanHasDecision()) return;
            removeCustomContextMenu();
            this.resolutionChoice?.close();
            document.body.classList.add('resolving-choice');
            this.selectionStatus.textContent = '';
            const decision = game.currentDecision(event.chooser);
            if (!decision || !("choiceKind" in decision)) return;
            this.resolutionChoice = new UIResolutionChoice(this, decision,
                event.choice.kind === ResolutionChoiceKind.Card ? event.choice : undefined);
            this.resolutionChoice.open();
        });
        gameEventManager.onPerformed(GameEventType.SubmitResolutionChoice, () => {
            this.resolutionChoice?.close();
            this.resolutionChoice = undefined;
            this.selectionStatus.textContent = '';
            document.body.classList.remove('resolving-choice');
        });

        const turnLabel = new DOMLabel("", { top: '125px', left: '25px' });
        const currentStepLabel = new DOMLabel("", { top: '150px', left: '25px' });
        const advanceButton = new DOMButton("", { top: '175px', left: '25px' },
            advanceGame);
        const turnControls = [turnLabel, currentStepLabel, advanceButton];
        for (const control of turnControls)
            control.className = 'turn-control';
        this.specialActionControls.className = 'turn-control special-action-controls';
        this.specialActionControls.setAttribute('aria-label', 'Special actions');
        document.body.append(this.specialActionControls);
        let previousViewer: Player | null;
        gameEventManager.onPerformed(GameEventType.All, () => {
            const viewer = this.viewingPlayer;
            if (viewer !== previousViewer) {
                previousViewer = viewer;
                perspective.textContent = viewer ? `Viewing as Player ${viewer.id}` : 'Public view';
                removeCustomContextMenu();
                this.announceCardSelection();
            }
            this.syncSpecialActions();
            this.updateManaPool();
        });

        const syncTurnControls = () => {
            if (game.isOver) {
                const winner = game.players.find(player => player.lossReason === undefined);
                turnLabel.text = winner ? `Player ${winner.id} wins` : "Draw";
                turnLabel.show();
                currentStepLabel.hide();
                advanceButton.hide();
                return;
            }
            const hidden = game.declarationPlayer || game.pendingCombatDamageChoice;
            for (const control of turnControls) {
                if (hidden)
                    control.hide();
                else
                    control.show();
            }
            const priority = game.priorityPlayer;
            currentStepLabel.text = Step.toString(game.currentStepIndex);
            const targeting = game.pendingTargeter;
            if (!humanHasDecision()) advanceButton.hide();
            advanceButton.text = targeting?.required ? `Player ${targeting.player.id} · Choose ${targeting.count === 1 ? "a target" : `${targeting.count} targets`}`
                : game.canEndTurn ? "End turn"
                : priority ? `Player ${priority.id} · Pass priority` : "Next step";
        };
        gameEventManager.records.on(GameRecordType.PlayerLost, () => {
            removeCustomContextMenu();
            syncTurnControls();
        }, { acrossGames: true });
        gameEventManager.records.on(GameRecordType.TurnStarted, ({ player }) => {
            turnLabel.text = `Player ${player.id}'s turn`;
        }, { acrossGames: true });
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

    addAIStatus(seat: number, retry: () => void) {
        const status = document.createElement("div");
        status.setAttribute("role", "status");
        const button = document.createElement("button");
        button.textContent = "Retry AI decision";
        button.hidden = true;
        button.onclick = retry;
        const idle = `Player ${seat} · OpenAI`;
        status.textContent = idle;
        this.lifeTotalsPanel.append(status, button);
        return (message: string, failed: boolean) => {
            status.textContent = message || idle;
            button.hidden = !failed;
        };
    }

    onPlayerAdded(player: Player) {
        if (this.players.length >= playerRotations.length) {
            console.log("Already at max players!!");
            return;
        }

        const uiPlayer = new UIPlayer(player, new PIXI.Point(), playerRotations[this.players.length]);
        pixi.stage.addChildAt(uiPlayer, pixi.stage.getChildIndex(this.cardOverlay));
        this.zones.set(player.hand, uiPlayer.hand);
        this.zones.set(player.battlefield, uiPlayer.battlefield);
        this.players.push(uiPlayer);
        this.playerToUIPlayer.set(player, uiPlayer);
        this.uiPlayerToPlayer.set(uiPlayer, player);
        const status = document.createElement('div');
        status.className = 'player-status';
        const label = createPlayerStatusLabel(player, apply => this.animations.enqueue(atPlayback(apply)));
        this.statusLabels.set(player, label);
        status.append(label);
        const piles = document.createElement('div');
        piles.className = `player-piles ${this.players.length === 1 ? 'bottom' : 'top'}`;
        piles.setAttribute('role', 'group');
        piles.setAttribute('aria-label', `Player ${player.id}’s piles`);
        piles.append(this.cardPiles.addPile(player.library, `Player ${player.id}’s library`),
            this.cardPiles.addPile(player.graveyard, `Player ${player.id}’s graveyard`));
        document.body.append(piles);
        this.lifeTotalsPanel.append(status);
        this.layoutBoard();
    }

    get viewingPlayer() {
        return viewingPlayer();
    }

    private updateManaPool() {
        const request = game.pendingTargeter;
        const source = request?.source;
        const player = game.players[this.resolutionChoice?.player] ?? game.pendingCombatDamageChoice?.player
            ?? request?.player ?? source?.controller ?? source?.owner ?? game.activePlayer() ?? game.currentTurnPlayer();
        const text = player ? `Player ${player.id}’s mana pool · ${formatManaPool(player.manaPool)}` : '';
        if (this.manaPool.textContent !== text)
            this.manaPool.textContent = text;
    }

    @autobind
    private layoutBoard() {
        this.players.forEach((player, index) => {
            player.position.set(pixi.screen.width / 2, index === 0 ? pixi.screen.height : 0);
            player.hand.updatePositions();
        });
        this.stack.layout();
        this.targetPicker?.layoutPreview();
    }

    playerStatusPosition(player: Player) {
        const label = this.statusLabels.get(player);
        if (label) return elementPosition(label);
    }

    showPlayerImpact(player: Player, text: string) {
        const label = this.statusLabels.get(player);
        if (!label) return;
        label.textContent = text;
        label.classList.add("taking-damage");
        return () => label.classList.remove("taking-damage");
    }

    stackAbilityPosition(ability?: StackAbility) { return this.stack.abilityPosition(ability); }

    showCopy(copy: CardObject, appearance: CardAppearance) {
        this.stack.addCard(this.createCardView(copy, appearance));
    }

    zoneAnimation(event: ZoneChanged): BoardAnimation {
        const { newObject, newZone, oldObject, oldZone } = event;
        const appearance = cardAppearance(newObject, newZone.kind);
        const departure = cardAppearance(oldObject, oldZone?.kind);
        const leavePile = this.cardPiles.capturePile(oldZone);
        const enterPile = this.cardPiles.capturePile(newZone);
        const reveal = oldObject.faceDown && !appearance.faceDown;
        const attachedTo = newObject instanceof Permanent ? newObject.attachedTo : undefined;
        return { duration: 250, start: () => {
            // CR 708.9: Reveal publicly even when the destination is a hand or library.
            if (reveal) {
                const line = document.createElement("div");
                line.textContent = `${oldObject.displayName} was ${oldObject.card.def.name}.`;
                this.revealedCards.append(line);
            }
            let view = this.getCardView(oldObject);
            const source = view?.battlefieldGroup?.battlefield ?? this.zones.get(oldZone);
            const host = this.getCardView(attachedTo)?.battlefieldGroup;
            const destination = this.zones.get(newZone);
            const transform = view?.parent ? view.getGlobalTransform() : this.cardPiles.pileTransform(oldZone);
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
                return view.moveIntoPlace(transform);
            }

            const pile = this.cardPiles.pileTransform(newZone);
            if (!transform || !pile) {
                view?.setObject(newObject, appearance);
                enterPile();
                return;
            }
            // A card can travel directly between piles without ever having had a board view.
            view ??= this.createCardView(oldObject, departure);
            this.boardAnimations.layer.addChild(view);
            return view.moveToPile(transform, pile, () => {
                view.setObject(newObject, appearance);
                enterPile();
            });
        } };
    }

    getCardView(object?: CardObject): UICard | undefined {
        const view = object && this.cardToUICard.get(object.card.id);
        return view?.object === object ? view : undefined;
    }

    get targetingBoardOnly() {
        return !!this.targetPicker && !(this.targetPicker.request.targetType & TargetType.Spell);
    }

    zonePosition(zone?: Zone) {
        const transform = this.cardPiles.pileTransform(zone);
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
