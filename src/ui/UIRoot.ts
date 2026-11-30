import { setCardText } from "./cardSymbols";
import { RulesEventType,type ZoneChanged } from "@engine/events/RulesEvent";
import * as PIXI from "pixi.js";

import { ActionTarget,getTargetTypeKey,Targeter,TargetType,TargetTypesMap } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { CardObject,Permanent } from "@engine/GameObject";
import { GameEvent_Advance,type GameEvent_TurnStart } from "@engine/events";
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
import { drawArrow } from "@ui/drawUtility";
import UICard from "@ui/UICard";
import uiEventManager,{ UIEvent_CardClicked,UIEventType } from "@ui/UIEventManager";
import { UICombat } from "@ui/UICombat";
import { UICardSelection } from "@ui/UICardSelection";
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

type UITarget = UICard | UIPlayer;

export class UITargeter {
    source: UICard;
    private readonly stopWatchingSource: () => void;
    private readonly sourceObject?: CardObject;
    targetType: TargetType;
    count: number;

    private readonly selectedArrows = new Map<ActionTarget, PIXI.Graphics>();
    readonly cardSelection?: UICardSelection;

    private readonly cursorArrow: PIXI.Graphics;
    playerAreas: PIXI.Graphics[] = [];

    validateTargets: (targets: ActionTarget[]) => boolean;
    onTargeted: (targets: ActionTarget[]) => void;
    onCancelled: () => void;

    constructor(private readonly root: UIRoot, source: UICard, targetType: TargetType, count: number, validateTargets: (target: ActionTarget[]) => boolean, onTargeted: (targets: ActionTarget[]) => void, onCancelled: (() => void) | null,
        private readonly canSelectTarget?: Targeter["canSelectTarget"], private readonly required = false) {
        this.source = source;
        this.sourceObject = source?.object;
        this.targetType = targetType;
        this.count = count;
        this.validateTargets = validateTargets;
        this.onTargeted = onTargeted;
        this.onCancelled = onCancelled;

        this.cursorArrow = this.createArrow();

        if ((targetType & (TargetType.Permanent | TargetType.Spell)) !== 0) {
            uiEventManager.on(UIEventType.CardClicked, this.onCardTargetClicked);
            if (this.canSelectTarget) {
                this.cardSelection = new UICardSelection(card => this.onCardTargetClicked(new UIEvent_CardClicked(card)), count);
                this.updateCardSelection();
            }
        }

        if ((targetType & TargetType.Player) != 0) {
            for (const player of game.players) {
                const area = new PIXI.Graphics();
                area.rect(-50, -50, 100, 100);
                area.fill(0xde3249);
                area.eventMode = "static";
                area.on('pointerup', this.onPlayerAreaClicked);
                this.playerAreas.push(area);
                this.root.playerToUIPlayer.get(player).addChild(area);
            }
        }

        pixi.stage.on('pointerup', this.onStagePointerUp);
        gameEventManager.onPerformed(GameEventType.StepEnd, this.remove);
        this.stopWatchingSource = gameEventManager.rules.on(RulesEventType.ZoneChanged, this.onSourceMoved);
    }

    private createArrow(target?: UITarget) {
        const arrow = pixi.stage.addChild(new PIXI.Graphics());
        arrow.eventMode = "none";
        arrow.onRender = () => {
            const start = this.source?.getGlobalPosition() ?? new PIXI.Point(pixi.screen.width / 2, pixi.screen.height / 2);
            const tip = target?.getGlobalPosition() ?? this.root.mousePos;
            drawArrow(arrow, start, tip, {
                color: 0xff0000, lineWidth: 5, arrowheadLength: 25, arrowheadAngle: Math.PI / 6,
                alpha: !target && this.selectedArrows.size > 0 ? 0.4 : 0.8,
            });
        };
        return arrow;
    }

    private clearSelectedArrows() {
        for (const arrow of this.selectedArrows.values())
            arrow.destroy();
        this.selectedArrows.clear();
    }

    @autobind
    private onStagePointerUp(event: PIXI.FederatedPointerEvent) {
        if (event.button === 2 && !this.required) {
            this.remove();
            this.onCancelled?.();
        }
    }

    @autobind
    private onSourceMoved(event: ZoneChanged) {
        if (event.oldObject === this.sourceObject && !this.required) {
            this.remove();
            this.onCancelled?.();
        }
    }

    @autobind
    private onCardTargetClicked(event: UIEvent_CardClicked) {
        const clickedType = TargetTypesMap[getTargetTypeKey(event.object)];
        if ((this.targetType & clickedType) === 0)
            return;

        const uiCard = this.root.getCardView(event.object);

        if (uiCard)
            this.select(event.object, uiCard);
    }

    @autobind
    onPlayerAreaClicked(event: PIXI.FederatedPointerEvent) {
        if (event.button !== 0)
            return;

        const uiPlayer = event.target.parent as UIPlayer;
        this.select(uiPlayer.player, uiPlayer);
    }

    private updateCardSelection() {
        if (!this.cardSelection)
            return;

        const cards = [...game.players.flatMap(player => player.battlefield.objects),
            ...game.stack.objects.filter(object => object instanceof CardObject)];
        this.cardSelection.setCards(cards.filter(card => this.canSelectTarget(card)),
            [...this.selectedArrows.keys()].filter(target => target instanceof CardObject));
    }

    private select(target: ActionTarget, view: UITarget) {
        if (this.count === 1) {
            if (this.validateTargets([target])) {
                this.onTargeted([target]);
            } else {
                this.updateCardSelection();
            }
            return;
        }
        if (!this.canSelectTarget?.(target)) {
            this.updateCardSelection();
            return;
        }

        const arrow = this.selectedArrows.get(target);
        if (arrow) {
            arrow.destroy();
            this.selectedArrows.delete(target);
        } else {
            this.selectedArrows.set(target, this.createArrow(view));
        }
        if (this.selectedArrows.size === this.count) {
            const targets = [...this.selectedArrows.keys()];
            if (this.validateTargets(targets)) {
                this.onTargeted(targets);
                return;
            }
            this.clearSelectedArrows();
        }
        this.updateCardSelection();
    }

    @autobind
    remove() {
        gameEventManager.offPerformed(GameEventType.StepEnd, this.remove);
        this.stopWatchingSource();
        pixi.stage.off('pointerup', this.onStagePointerUp);
        this.cursorArrow.destroy();
        this.clearSelectedArrows();

        if ((this.targetType & TargetType.Player) != 0) {
            for (const area of this.playerAreas) {
                area.parent.removeChild(area);
            }

            this.playerAreas.length = 0;
        }

        if ((this.targetType & (TargetType.Permanent | TargetType.Spell)) !== 0)
            uiEventManager.off(UIEventType.CardClicked, this.onCardTargetClicked);
    }
}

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
    private readonly cardPiles = new UICardPiles(() => this.syncSpecialActions());
    private readonly specialActionControls = document.createElement('div');
    private visibleSpecialActions: readonly SpecialAction[] = [];

    get cardSelection() {
        return this.resolutionChoice ? this.resolutionChoice.cardSelection : this.targetPicker?.cardSelection ?? this.combat.cardSelection;
    }

    mousePos = new PIXI.Point();

    static init() {
        uiRoot = new UIRoot();
    }

    constructor() {
        super();

        this.cardOverlay.eventMode = 'none';
        pixi.stage.addChild(this.cardOverlay);
        gameEventManager.rules.on(RulesEventType.ZoneChanged, this.onCardChangedZone, { acrossGames: true });
        pixi.renderer.on('resize', this.layoutBoard);
        this.combat = new UICombat(this);
        this.stack = new UIStack(game.stack, this);
        this.zones.set(game.stack, this.stack);
        pixi.stage.addChild(this.stack);
        this.setupCardSelectionKeyboard();

        this.lifeTotalsPanel.className = 'life-totals';
        this.lifeTotalsPanel.setAttribute('aria-label', 'Player status');
        this.manaPool.className = 'mana-pool';
        this.manaPool.setAttribute('role', 'status');
        this.lifeTotalsPanel.append(this.cardPiles.addPile(game.exile, 'Exile'));
        this.lifeTotalsPanel.append(this.manaPool);
        document.body.append(this.lifeTotalsPanel);
        gameEventManager.rules.on(RulesEventType.DamageDealt, event => {
            if (event.recipient instanceof Player)
                this.updatePlayerStatus(event.recipient);
        }, { acrossGames: true });

        gameEventManager.rules.on(RulesEventType.LifeGained, event => this.updatePlayerStatus(event.player), { acrossGames: true });

        for (const type of [RulesEventType.CountersPut, RulesEventType.CountersRemoved] as const)
            gameEventManager.rules.on(type, ({ holder }) => {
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
            if (request.zone === ZoneKind.Graveyard) {
                if (!this.cardPiles.openForTargeting(request)) {
                    request.onCancelled?.();
                    this.syncSpecialActions();
                }
                return;
            }

            if (request.targetType === TargetType.Player && request.count === 1) {
                this.showPlayerTargetDialog(request);
                return;
            }

            const targeter = this.targetPicker = new UITargeter(
                this,
                this.getCardView(request.source),
                request.targetType,
                request.count,
                request.validateTargets,
                targets => {
                    targeter.remove();
                    this.targetPicker = undefined;
                    request.onTargeted(targets, game.decisionMakerFor(request.player));
                    this.syncSpecialActions();
                },
                () => {
                    this.targetPicker = undefined;
                    request.onCancelled?.();
                    this.syncSpecialActions();
                }, request.canSelectTarget, request.required
            );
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
        gameEventManager.rules.on(RulesEventType.PlayerLost, event => {
            removeCustomContextMenu();
            this.updatePlayerStatus(event.player);
            syncTurnControls();
        }, { acrossGames: true });
        gameEventManager.onPerformed(GameEventType.TurnStart, (event: GameEvent_TurnStart) => turnLabel.text = `Player ${event.player.id}'s turn`);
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
        gameEventManager.rules.on(RulesEventType.ZoneChanged, syncTurnControls, { acrossGames: true });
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
        if (!this.resolutionChoice && !this.combat.handleBlockerClick(object))
            uiEventManager.fire(new UIEvent_CardClicked(object));
    }

    focusCardSelection() {
        if (this.cardSelection?.focusedCard)
            pixi.canvas.focus();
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

    private showPlayerTargetDialog(request: Targeter) {
        const dialog = document.createElement('dialog');
        dialog.className = 'spell-target-dialog';
        const heading = document.createElement('h2');
        heading.id = 'spell-target-heading';
        heading.textContent = `Choose a player for ${request.source.name}`;
        dialog.setAttribute('aria-labelledby', heading.id);
        dialog.append(heading);

        const close = () => {
            stopWatchingSource();
            dialog.close();
            dialog.remove();
        };
        const cancel = () => {
            close();
            request.onCancelled?.();
            this.syncSpecialActions();
        };
        const onSourceMoved = (event: ZoneChanged) => {
            if (event.oldObject === request.source && request.onCancelled)
                cancel();
        };

        const choices = document.createElement('div');
        choices.className = 'spell-target-choices';
        for (const player of game.players) {
            if (!request.validateTargets([player]))
                continue;

            const button = document.createElement('button');
            button.textContent = player === game.decisionMakerFor(request.player ?? request.source.owner) ? 'Yourself' : `Player ${player.id}`;
            button.addEventListener('click', () => {
                if (!request.validateTargets([player]))
                    return;
                close();
                request.onTargeted([player], game.decisionMakerFor(request.player));
                this.syncSpecialActions();
            });
            choices.append(button);
        }

        if (request.onCancelled) {
            const cancelButton = document.createElement('button');
            cancelButton.textContent = 'Cancel';
            cancelButton.addEventListener('click', cancel);
            choices.append(cancelButton);
        }
        dialog.addEventListener('cancel', event => {
            event.preventDefault();
            if (request.onCancelled)
                cancel();
        });

        dialog.append(choices);
        document.body.append(dialog);
        const stopWatchingSource = gameEventManager.rules.on(RulesEventType.ZoneChanged, onSourceMoved);
        dialog.showModal();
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
            view = new UICard(newObject);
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

    registerCard(view: UICard) {
        this.cardToUICard.set(view.card.id, view);
    }
}

export let uiRoot: UIRoot;
