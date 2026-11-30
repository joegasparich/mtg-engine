import { setCardText } from "./cardSymbols";
import { GameRecordType,type ZoneChanged } from "@engine/events/GameRecord";
import * as PIXI from "pixi.js";

import { TargetType } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { CardObject,Permanent } from "@engine/GameObject";
import { GameEvent_Advance } from "@engine/events";
import type { GameEvent_CeaseToExist } from "@engine/events/GameEvent_CopySpell";
import { GameEvent_StartTargeting } from "@engine/events/GameEvent_StartTargeting";
import type { GameEvent_RequestResolutionChoice } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game,type SpecialAction } from "@engine/Game";
import Player from "@engine/Player";
import { Battlefield, Zone, ZoneKind } from "@engine/Zone";
import { Step } from "@engine/Step";
import { removeCustomContextMenu } from "@ui/contextMenu";
import DOMButton from "@ui/dom/DOMButton";
import DOMLabel from "@ui/dom/DOMLabel";
import { formatManaPool } from "@ui/manaPool";
import { UITargeter } from "@ui/UITargeter";
import UICard from "@ui/UICard";
import uiEventManager,{ UIEvent_CardClicked } from "@ui/UIEventManager";
import { UICombat } from "@ui/UICombat";
import { UICardPiles } from "@ui/UICardPiles";
import { UIPlayer } from "@ui/UIPlayer";
import { UIResolutionChoice } from "@ui/UIResolutionChoice";
import { UIStack } from "@ui/UIStack";
import { UIZone } from "@ui/UIZone";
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
    players: UIPlayer[] = [];
    playerToUIPlayer = new Map<Player, UIPlayer>();
    uiPlayerToPlayer = new Map<UIPlayer, Player>();
    cardToUICard = new Map<number, UICard>();

    private readonly zones = new Map<Zone, UIZone<PIXI.Container>>();
    private readonly stack: UIStack;
    readonly cardOverlay = new PIXI.RenderLayer();
    readonly combat: UICombat;
    private resolutionChoice?: UIResolutionChoice;
    private targetPicker?: UITargeter;
    private readonly selectionStatus = document.createElement('p');
    private readonly lifeTotalsPanel = document.createElement('aside');
    private readonly lifeTotals = new Map<Player, HTMLElement>();
    private readonly manaPool = document.createElement('div');
    private readonly cardPiles = new UICardPiles();
    private readonly specialActionControls = document.createElement('div');
    private visibleSpecialActions: readonly SpecialAction[] = [];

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
        gameEventManager.records.on(GameRecordType.ZoneChanged, this.onCardChangedZone, { acrossGames: true });
        pixi.renderer.on('resize', this.layoutBoard);
        this.combat = new UICombat(this);
        this.stack = new UIStack(game.stack, this);
        this.zones.set(game.stack, this.stack);
        gameEventManager.records.on(GameRecordType.SpellCopied, ({ copy }) => this.stack.addCard(this.createCardView(copy)), { acrossGames: true });
        gameEventManager.onPerformed(GameEventType.CeaseToExist, ({ object, zone }: GameEvent_CeaseToExist) => {
            const view = this.getCardView(object);
            if (view) {
                this.zones.get(zone)?.removeCard(view);
                this.cardToUICard.delete(object.card.id);
                view.destroy({ children: true });
            }
            this.cardPiles.refreshZones(zone);
        });
        pixi.stage.addChild(this.stack);
        this.setupCardSelectionKeyboard();

        this.lifeTotalsPanel.className = 'life-totals';
        this.lifeTotalsPanel.setAttribute('aria-label', 'Player status');
        this.manaPool.className = 'mana-pool';
        this.manaPool.setAttribute('role', 'status');
        this.lifeTotalsPanel.append(this.cardPiles.addPile(game.exile, 'Exile'));
        this.lifeTotalsPanel.append(this.manaPool);
        document.body.append(this.lifeTotalsPanel);
        gameEventManager.records.on(GameRecordType.DamageDealt, event => {
            if (event.recipient instanceof Player)
                this.updatePlayerStatus(event.recipient);
        }, { acrossGames: true });

        gameEventManager.records.on(GameRecordType.LifeGained, event => this.updatePlayerStatus(event.player), { acrossGames: true });

        for (const type of [GameRecordType.CountersPut, GameRecordType.CountersRemoved] as const)
            gameEventManager.records.on(type, ({ holder }) => {
                if (holder instanceof Player) this.updatePlayerStatus(holder);
            }, { acrossGames: true });

        const devControls = document.createElement('div');
        devControls.className = 'testing-controls';
        const addDevCheckbox = (text: string, checked: boolean, onChange: (enabled: boolean) => void) => {
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = checked;
            input.addEventListener('change', () => onChange(input.checked));
            const label = document.createElement('label');
            label.className = 'testing-toggle';
            label.append(input, text);
            devControls.append(label);
        };
        addDevCheckbox('Infinite mana (testing)', game.infiniteMana, enabled => {
            game.infiniteMana = enabled;
            playerActionManager.refreshCardActionsForUI();
            this.syncSpecialActions();
        });
        addDevCheckbox('Auto-pass priority (testing)', game.autoPassPriority, enabled => {
            game.autoPassPriority = enabled;
            game.checkState();
        });
        addDevCheckbox('Manual graveyard ordering', gameEventManager.manualGraveyardOrdering, enabled => {
            gameEventManager.manualGraveyardOrdering = enabled;
        });
        document.body.append(devControls);

        gameEventManager.onPerformed(GameEventType.StartTargeting, (event: GameEvent_StartTargeting) => {
            const request = event.targeter;
            if (game.pendingTargeter !== request)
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
            removeCustomContextMenu();
            this.resolutionChoice?.close();
            document.body.classList.add('resolving-choice');
            this.selectionStatus.textContent = '';
            this.resolutionChoice = new UIResolutionChoice(this, event.choice, event.chooser);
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
            () => gameEventManager.addEvent(new GameEvent_Advance()));
        const turnControls = [turnLabel, currentStepLabel, advanceButton];
        for (const control of turnControls)
            control.className = 'turn-control';
        this.specialActionControls.className = 'turn-control special-action-controls';
        this.specialActionControls.setAttribute('aria-label', 'Special actions');
        document.body.append(this.specialActionControls);
        gameEventManager.onPerformed(GameEventType.All, () => {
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
            advanceButton.text = targeting?.required ? `Player ${targeting.player.id} · Choose ${targeting.count === 1 ? "a target" : `${targeting.count} targets`}`
                : game.canEndTurn ? "End turn"
                : priority ? `Player ${priority.id} · Pass priority` : "Next step";
        };
        gameEventManager.records.on(GameRecordType.PlayerLost, event => {
            removeCustomContextMenu();
            this.updatePlayerStatus(event.player);
            syncTurnControls();
        }, { acrossGames: true });
        gameEventManager.records.on(GameRecordType.TurnStarted, ({ player }) => {
            turnLabel.text = `Player ${player.id}'s turn`;
        }, { acrossGames: true });
        gameEventManager.onPerformed(GameEventType.PriorityChanged, () => {
            removeCustomContextMenu();
            for (const player of this.lifeTotals.keys())
                this.updatePlayerStatus(player);
            syncTurnControls();
        });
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
        this.selectionStatus.textContent = card
            ? `${card.name}${card instanceof Permanent && card.tapped ? ', tapped' : ''}${selection.stateFor(card) === 'selected' ? ', selected' : ''}`
            : '';
    }

    private syncSpecialActions() {
        const player = game.priorityPlayer;
        const actions = player ? game.getSpecialActions(player) : [];
        if (actions.length === this.visibleSpecialActions.length
            && actions.every((action, index) => action === this.visibleSpecialActions[index]))
            return;

        this.visibleSpecialActions = actions;
        this.specialActionControls.replaceChildren(...actions.map(action => {
            const button = document.createElement('button');
            setCardText(button, action.label);
            button.addEventListener('click', () => game.takeSpecialAction(player, action));
            return button;
        }));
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
        const lifeTotal = document.createElement('span');
        lifeTotal.setAttribute('aria-live', 'polite');
        this.lifeTotals.set(player, lifeTotal);
        this.updatePlayerStatus(player);
        const status = document.createElement('div');
        status.className = 'player-status';
        status.append(lifeTotal, this.cardPiles.addPile(player.graveyard, `Player ${player.id}’s graveyard`));
        this.lifeTotalsPanel.append(status);
        this.layoutBoard();
    }

    private updatePlayerStatus(player: Player) {
        const label = this.lifeTotals.get(player);
        const counters = Array.from(player.counters, ([kind, count]) => `${count} × ${kind}`);
        const text = [`Player ${player.id} · ${player.life} life`, ...counters].join(" · ");
        if (label && label.textContent !== text)
            label.textContent = text;
    }

    private updateManaPool() {
        const request = game.pendingTargeter;
        const source = request?.source;
        const player = this.resolutionChoice?.player ?? game.pendingCombatDamageChoice?.player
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

    @autobind
    private onCardChangedZone(event: ZoneChanged) {
        const { oldObject, newObject } = event;
        let view = this.getCardView(oldObject);
        const source = view?.battlefieldGroup?.battlefield ?? this.zones.get(event.oldZone);
        const host = newObject instanceof Permanent ? this.getCardView(newObject.attachedTo) : undefined;
        const destination = host?.battlefieldGroup?.battlefield ?? this.zones.get(event.newZone);

        if (view) {
            const origin = view.parent ? view.getGlobalPosition() : undefined;
            if (source && view.parent) {
                if (event.oldZone instanceof Battlefield && !(event.newZone instanceof Battlefield))
                    source.animateExit(view);
                source.removeCard(view);
            }
            view.setObject(newObject);
            destination?.addCard(view, origin);
        } else if (destination) {
            view = this.createCardView(newObject);
            destination.addCard(view);
        }

        // Preserve the hand drag coordinates through the intermediate stack object.
        if (view && event.newZone !== game.stack)
            view.battlefieldDrop = undefined;

        this.cardPiles.onCardChangedZone(event);
    }

    getCardView(object?: CardObject): UICard | undefined {
        const view = object && this.cardToUICard.get(object.card.id);
        return view?.object === object ? view : undefined;
    }

    get targetingBoardOnly() {
        return !!this.targetPicker && !(this.targetPicker.request.targetType & TargetType.Spell);
    }

    getPileCardPosition(card: CardObject) { return this.cardPiles.cardPosition(card); }

    private createCardView(object: CardObject) {
        const view = new UICard(object);
        this.cardToUICard.set(view.card.id, view);
        return view;
    }
}

export let uiRoot: UIRoot;
