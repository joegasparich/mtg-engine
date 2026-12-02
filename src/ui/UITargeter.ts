import * as PIXI from "pixi.js";
import { type ActionTarget,getTargetTypeKey,targetCandidates,type Targeter,TargetType,TargetTypesMap } from "@engine/actions";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { GameRecordType,type ZoneChanged } from "@engine/events/GameRecord";
import { DecisionKind,type PlayerDecision } from "@engine/PlayerDecision";
import { subject,targetName } from "@engine/PlayerObservation";
import { game } from "@engine/Game";
import { CardObject,StackAbility } from "@engine/GameObject";
import Player from "@engine/Player";
import { autobind } from "@utility/typeUtility";
import { drawArrow,targetingArrowStyle } from "./drawUtility";
import { dragDecisionPanel } from "./dom/dragDecisionPanel";
import UICard from "./UICard";
import { UICardSelection } from "./UICardSelection";
import uiEventManager,{ UIEvent_CardClicked,UIEventType } from "./UIEventManager";
import { pixi,type default as UIRoot } from "./UIRoot";

export class UITargeter {
    readonly source: UICard;
    private readonly preview?: UICard;
    private readonly stopWatchingSource: () => void;
    private readonly selectedArrows = new Map<ActionTarget, PIXI.Graphics>();
    private readonly cursorArrow: PIXI.Graphics;
    readonly cardSelection?: UICardSelection;
    onSelectionChanged?: () => void;
    readonly playerAreas: PIXI.Graphics[] = [];
    private readonly controls?: HTMLElement;

    private readonly decision: Extract<PlayerDecision, { kind: DecisionKind.Targets }>;

    constructor(private readonly root: UIRoot, readonly request: Targeter, private readonly onClose: () => void) {
        const decision = game.currentDecision();
        if (decision?.kind !== DecisionKind.Targets || request !== game.pendingTargeter) throw new Error("Expected the current target request");
        this.decision = decision;
        const source = root.getCardView(request.source);
        if (source?.parent) this.source = source;
        else {
            // A spell copy chooses its targets before entering the stack (707.10c).
            this.preview = this.source = pixi.stage.addChild(new UICard(request.source));
            this.preview.eventMode = "none";
            this.layoutPreview();
        }
        this.cursorArrow = this.createArrow();

        if (request.targetType & (TargetType.Permanent | TargetType.Spell)) {
            uiEventManager.on(UIEventType.CardClicked, this.onCardTargetClicked);
            this.cardSelection = new UICardSelection(card => this.select(card), request.count);
            this.updateCardSelection();
        }
        if (request.targetType & TargetType.Player) {
            for (const player of game.remainingPlayers) {
                this.playerAreas.push(this.root.playerToUIPlayer.get(player).addTargetArea(() => this.select(player)));
            }
        }
        if (request.originalTargets || request.targetType === TargetType.Player || request.targetType & TargetType.ActivatedAbility
            || (game.players.length > 2 && request.targetType & TargetType.Player)) {
            this.controls = document.createElement("section");
            this.controls.className = "card-selection-panel";
            this.controls.setAttribute("aria-label", `Targets for ${request.source.displayName}`);
            this.updateControls();
            document.body.append(this.controls);
        }
        pixi.stage.on("pointerup", this.onStagePointerUp);
        gameEventManager.onPerformed(GameEventType.StepEnd, this.remove);
        this.stopWatchingSource = gameEventManager.records.on(GameRecordType.ZoneChanged, this.onSourceMoved);
    }

    layoutPreview() {
        this.preview?.layoutTargetPreview();
    }

    private createArrow(target?: ActionTarget) {
        const arrow = pixi.stage.addChild(new PIXI.Graphics());
        arrow.eventMode = "none";
        arrow.onRender = () => {
            let tip: PIXI.PointData = this.root.mousePos;
            if (target instanceof Player) tip = this.root.playerToUIPlayer.get(target)?.targetAnchor.getGlobalPosition();
            else if (target instanceof StackAbility) tip = this.root.stackAbilityPosition(target);
            else if (target instanceof CardObject) {
                const view = this.root.getCardView(target);
                tip = view?.parent ? view.getGlobalPosition() : this.root.getPileCardPosition(target);
            }
            // An inherited target may already have left its zone.
            if (!tip) { arrow.clear(); return; }
            const style = !target && this.selectedArrows.size > 0 ? { ...targetingArrowStyle, alpha: 0.4 } : targetingArrowStyle;
            drawArrow(arrow, this.source.getGlobalPosition(), tip, style);
        };
        return arrow;
    }

    @autobind
    private onStagePointerUp(event: PIXI.FederatedPointerEvent) {
        if (event.button === 2 && this.request.onCancelled) this.cancel();
    }

    @autobind
    private onSourceMoved(event: ZoneChanged) {
        if (event.oldObject === this.request.source && this.request.onCancelled) this.cancel();
    }

    @autobind
    private onCardTargetClicked(event: UIEvent_CardClicked) {
        if (this.request.targetType & TargetTypesMap[getTargetTypeKey(event.object)])
            this.select(event.object);
    }

    private updateCardSelection() {
        if (!this.cardSelection) return;
        const cards = targetCandidates(this.request).filter(target => target instanceof CardObject);
        this.cardSelection.setCards(cards.filter(card => this.canSelect(card)),
            [...this.selectedArrows.keys()].filter(target => target instanceof CardObject));
    }

    isSelected(target: ActionTarget) { return this.selectedArrows.has(target); }

    canSelect(target: ActionTarget): boolean {
        return this.isSelected(target) || target === this.request.originalTargets?.[this.selectedArrows.size]
            || this.request.canSelectTarget(target);
    }

    select(target: ActionTarget) {
        if (!this.canSelect(target)) {
            this.updateCardSelection();
            return;
        }
        if (this.request.count === 1) {
            this.finish([target]);
            return;
        }
        const arrow = this.selectedArrows.get(target);
        if (arrow) {
            arrow.destroy();
            this.selectedArrows.delete(target);
        } else {
            this.selectedArrows.set(target, this.createArrow(target));
        }
        if (this.selectedArrows.size === this.request.count) {
            const targets = [...this.selectedArrows.keys()];
            if (this.request.validateTargets(targets)) {
                this.finish(targets);
                return;
            }
            this.clearSelectedArrows();
        }
        this.updateCardSelection();
        this.updateControls();
        this.onSelectionChanged?.();
    }

    focusControls() { this.controls?.querySelector<HTMLButtonElement>("button:enabled")?.focus(); }

    private updateControls() {
        if (!this.controls) return;
        const { originalTargets, source, count, targetType } = this.request;
        const chosen = [...this.selectedArrows.keys()];
        const heading = document.createElement("h2");
        heading.textContent = count === 1 ? `Choose a target for ${source.displayName}` : `${source.displayName} · Target ${chosen.length + 1} of ${count}`;
        this.controls.replaceChildren(heading);
        dragDecisionPanel(this.controls, heading);
        const button = (label: string, click: () => void, disabled = false) => {
            const control = document.createElement("button");
            control.textContent = label;
            control.disabled = disabled;
            control.addEventListener("click", click);
            this.controls.append(control);
        };
        if (targetType & TargetType.Player) {
            for (const player of game.remainingPlayers)
                if (this.canSelect(player)) button(player.name, () => this.select(player));
        }
        if (targetType & TargetType.ActivatedAbility) {
            for (const target of targetCandidates(this.request)) {
                if (target instanceof StackAbility && this.canSelect(target))
                    button(`${target.source.displayName} · ${target.ability.getRulesText()}`, () => this.select(target));
            }
        }
        if (originalTargets) {
            const original = originalTargets[chosen.length];
            const name = targetName(original);
            button(`Keep ${name}`, () => this.select(original), this.isSelected(original));
            if (chosen.length + 1 < count) {
                const remaining = [...chosen, ...originalTargets.slice(chosen.length)];
                button(chosen.length ? "Keep remaining targets" : "Keep all targets",
                    () => this.finish(remaining), !this.request.validateTargets(remaining));
            }
        }
        if (this.request.onCancelled) button("Cancel", () => this.cancel());
    }

    private finish(targets: ActionTarget[]) {
        const indices = targets.map(target => {
            const ref = subject(target);
            return this.decision.options.findIndex(option => option.kind === ref.kind && option.id === ref.id);
        });
        if (!game.canSubmitDecision(this.decision.chooser, this.decision.id, indices)) return;
        this.remove();
        game.submitDecision(this.decision.chooser, this.decision.id, indices);
    }

    cancel() {
        if (!this.request.onCancelled) return;
        this.remove();
        game.submitDecision(this.decision.chooser, this.decision.id, null);
    }

    private clearSelectedArrows() {
        for (const arrow of this.selectedArrows.values()) arrow.destroy();
        this.selectedArrows.clear();
    }

    @autobind
    remove() {
        gameEventManager.offPerformed(GameEventType.StepEnd, this.remove);
        this.stopWatchingSource();
        pixi.stage.off("pointerup", this.onStagePointerUp);
        uiEventManager.off(UIEventType.CardClicked, this.onCardTargetClicked);
        this.cursorArrow.destroy();
        this.clearSelectedArrows();
        for (const area of this.playerAreas) area.destroy({ children: true });
        this.preview?.destroy({ children: true });
        this.controls?.remove();
        this.onClose();
    }
}
