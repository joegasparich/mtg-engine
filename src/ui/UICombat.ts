import { boardCombat,boardEvents,boardGame } from "./boardSource";
import { GameRecordType } from "@engine/events/GameRecord";
import * as PIXI from "pixi.js";

import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { actionMenu,advanceGame,canRequestEndTurn,humanHasDecision,requestEndTurn } from "./playerInput";
import { CardObject,Permanent } from "@engine/GameObject";
import { CombatDeclarationKind } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CombatDamageChoice } from "@engine/events/GameEvent_CombatDamageChoice";
import type { GameEvent_StepEnd } from "@engine/events/GameEvent_Step";
import { GameEventType } from "@engine/events/GameEventManager";
import Player from "@engine/Player";
import { Step,StepIndex } from "@engine/Step";
import { drawArrow,targetingArrowStyle } from "@ui/drawUtility";
import { dragDecisionPanel } from "./dom/dragDecisionPanel";
import type UICard from "@ui/UICard";
import { UICardSelection } from "@ui/UICardSelection";
import UIRoot,{ pixi } from "@ui/UIRoot";
import { autobind } from "@utility/typeUtility";

const ATTACK_COLOUR = 0xf6b96c;
const BLOCK_COLOUR = 0x83e6de;
const TARGET_COLOUR = 0xffe6a6;
const ELIGIBLE_BLOCK_COLOUR = 0x6ba9ae;
const LABEL_COLOUR = 0xe7edf0;
const attackArrowStyle = { color: ATTACK_COLOUR, lineWidth: 3, arrowheadLength: 14, alpha: 0.85 };

export class UICombat {
    private readonly overlay = new PIXI.Container();
    private readonly links = new PIXI.Container<PIXI.Graphics>();
    private readonly cursorArrow = new PIXI.Graphics();
    private readonly attackArrows = new Map<Permanent, PIXI.Graphics>();
    private readonly badges = new Map<Permanent, PIXI.Container>();
    private readonly attackNumbers = new Map<Permanent, number>();
    private readonly blockNumbers = new Map<Permanent, number>();
    private blockLinks: [Permanent, Permanent][] = [];
    private readonly highlighted = new Set<UICard>();
    private readonly panel = document.createElement('section');
    private readonly heading = document.createElement('h2');
    private readonly status = document.createElement('p');
    private readonly instruction = document.createElement('p');
    private readonly defenders = document.createElement("div");
    private readonly defenderAreas: PIXI.Graphics[] = [];
    private choosingDefender?: Permanent;
    private readonly removeBlock = document.createElement('button');
    private readonly formBand = document.createElement('button');
    private readonly cancelBand = document.createElement('button');
    private readonly bandList = document.createElement('div');
    private readonly confirm = document.createElement('button');
    private readonly endTurn = document.createElement('button');
    private readonly damageForm = document.createElement('form');
    private displayedDamageChoice?: CombatDamageChoice;
    private formingBand = false;
    private readonly bandSelection = new UICardSelection<Permanent>(() => this.sync());
    private selectedBlocker: Permanent | null = null;
    private readonly eligible: Set<Permanent> = new Set();
    private readonly legalTargets: Set<Permanent> = new Set();
    private readonly attackerSelection = new UICardSelection<Permanent>((card, selected) => {
        const kind = selected ? ActionKind.Attack : ActionKind.Withdraw;
        const options = actionMenu()?.options.filter(action => action.kind === kind && action.source === card.id) ?? [];
        this.choosingDefender = options.length > 1 ? card : undefined;
        if (options.length === 1) options[0].select();
        this.sync();
    });

    get cardSelection() {
        if (humanHasDecision() && boardGame().declarationPlayer && boardGame().currentStepIndex === StepIndex.DeclareAttackers && !boardGame().hasPendingPlayerInput)
            return this.formingBand ? this.bandSelection : this.attackerSelection;
    }

    get isSelectingAttackers() {
        return this.cardSelection === this.attackerSelection;
    }

    constructor(private readonly root: UIRoot) {
        this.overlay.eventMode = 'none';
        this.overlay.addChild(this.links, this.cursorArrow);
        pixi.stage.addChild(this.overlay);
        pixi.ticker.add(this.positionOverlay);

        this.heading.id = 'combat-heading';
        this.status.setAttribute('role', 'status');
        this.panel.className = 'card-selection-panel combat-panel';
        this.panel.setAttribute('aria-labelledby', this.heading.id);
        dragDecisionPanel(this.panel, this.heading);
        this.panel.hidden = true;
        this.removeBlock.textContent = 'Remove block';
        this.removeBlock.addEventListener('click', this.withdrawBlock);
        this.cancelBand.textContent = 'Cancel band';
        this.cancelBand.addEventListener('click', this.cancelBandSelection);
        this.formBand.addEventListener('click', this.editBand);
        this.bandList.className = 'combat-band-list';
        this.damageForm.className = 'combat-damage-form';
        this.confirm.addEventListener('click', advanceGame);
        this.endTurn.textContent = 'End';
        this.endTurn.setAttribute('aria-label', 'End turn');
        this.endTurn.addEventListener('click', requestEndTurn);
        this.panel.append(this.heading, this.status, this.instruction, this.defenders, this.removeBlock,
            this.bandList, this.formBand, this.cancelBand, this.confirm, this.endTurn, this.damageForm);
        document.body.append(this.panel);

        boardEvents().onPerformed(GameEventType.StepStart, () => {
            this.sync();
            if (this.cardSelection)
                this.root.focusCardSelection();
        });
        boardEvents().onPerformed(GameEventType.StepEnd, this.onStepEnd);
        boardEvents().onPerformed(GameEventType.PriorityChanged, this.sync);
        boardEvents().onPerformed(GameEventType.BeginBlockerDeclaration, this.sync);
        boardEvents().records.on(GameRecordType.ZoneChanged, this.sync, { acrossGames: true });
        boardEvents().records.on(GameRecordType.PhasedOut, this.sync, { acrossGames: true });
        boardEvents().records.on(GameRecordType.PhasedIn, this.sync, { acrossGames: true });
        boardEvents().records.on(GameRecordType.BecomesBlockedBy, this.sync, { acrossGames: true });
        boardEvents().onPerformed(GameEventType.RequestResolutionChoice, this.sync);
        boardCombat().onLabelsChanged(() => this.updateCards());
        boardEvents().onPerformed(GameEventType.RegeneratePermanent, this.sync);
        boardEvents().records.on(GameRecordType.BecomesTapped, this.sync, { acrossGames: true });
        boardEvents().records.on(GameRecordType.BecomesUntapped, this.sync, { acrossGames: true });
        boardEvents().onPerformed(GameEventType.RequestCombatDamageChoice, this.sync);
        boardEvents().onPerformed(GameEventType.SubmitCombatDamageChoice, this.sync);
        window.addEventListener('keydown', event => {
            if (event.key !== 'Escape')
                return;

            if (this.choosingDefender) {
                this.choosingDefender = undefined;
                this.sync();
            } else if (this.formingBand) {
                this.cancelBandSelection();
            } else if (this.selectedBlocker) {
                this.selectedBlocker = null;
                this.sync();
            }
        });
    }

    handleBlockerClick(object: CardObject): boolean {
        if (!(object instanceof Permanent) || !boardGame().declarationPlayer || boardGame().hasPendingPlayerInput
            || boardGame().currentStepIndex !== StepIndex.DeclareBlockers)
            return false;

        if (this.eligible.has(object)) {
            this.selectedBlocker = this.selectedBlocker === object ? null : object;
        } else if (this.selectedBlocker && boardCombat().attackingCreatures.has(object)) {
            if (!this.legalTargets.has(object)) {
                this.instruction.textContent = `${this.selectedBlocker.displayName} can’t block ${object.displayName}. Choose a highlighted attacker.`;
                return true;
            }

            actionMenu()?.options.find(action => action.kind === ActionKind.Block && action.source === this.selectedBlocker.id && action.target === object.id)?.select();
            this.selectedBlocker = null;
        } else {
            return false;
        }

        this.sync();
        return true;
    }

    @autobind
    private withdrawBlock() {
        if (!this.selectedBlocker)
            return;

        actionMenu()?.options.find(action => action.kind === ActionKind.Withdraw && action.source === this.selectedBlocker.id)?.select();
        this.selectedBlocker = null;
        this.sync();
    }

    @autobind
    private editBand() {
        if (this.formingBand) {
            const groups = boardCombat().attackingBands.map(band => [...band]);
            const bandDecision = actionMenu()?.bands;
            const ids = [...groups, this.bandSelection.selection].map(group => group.map(card => card.id));
            if (!bandDecision?.canSubmit(ids)) return;
            bandDecision.submit(ids);
        }

        this.formingBand = !this.formingBand;
        this.bandSelection.setCards([]);
        this.sync();
        this.root.focusCardSelection();
    }

    @autobind
    private cancelBandSelection() {
        this.formingBand = false;
        this.bandSelection.setCards([]);
        this.sync();
        this.root.focusCardSelection();
    }

    @autobind
    private onStepEnd(event: GameEvent_StepEnd) {
        this.clearDefenderAreas();
        this.choosingDefender = undefined;
        this.selectedBlocker = null;
        this.panel.hidden = true;
        if (event.stepIndex === StepIndex.DeclareAttackers) {
            this.formingBand = false;
            this.bandSelection.setCards([]);
            this.attackerSelection.setCards([]);
        }
        if (event.stepIndex === StepIndex.EndOfCombat) {
            this.attackNumbers.clear();
            this.blockNumbers.clear();
            this.updateCards();
        }
    }

    @autobind
    private sync() {
        const step = boardGame().currentStepIndex;
        const declaring = humanHasDecision() && !!boardGame().declarationPlayer;
        const attacking = declaring && step === StepIndex.DeclareAttackers;
        const actor = boardGame().activePlayer();
        const damageChoice = humanHasDecision() ? boardGame().pendingCombatDamageChoice : null;
        const attackers = boardCombat().attackingCreatures;
        const blockers = boardCombat().blockingCreatures;

        this.eligible.clear();
        this.legalTargets.clear();
        const menu = declaring && actor ? actionMenu() : undefined;
        const options = menu?.options ?? [];
        const editable = new Set(options.filter(action => action.kind === ActionKind.Withdraw
            || action.kind === (attacking ? ActionKind.Attack : ActionKind.Block)).map(action => action.source));
        for (const card of actor?.battlefield.objects ?? [])
            if (editable.has(card.id)) this.eligible.add(card);
        if (!this.eligible.has(this.selectedBlocker))
            this.selectedBlocker = null;

        if (attacking) {
            this.attackerSelection.setCards(new Set([...this.eligible, ...attackers.keys()]), attackers.keys());
            this.syncBandControls(menu?.bands);
        }

        if (this.selectedBlocker) {
            const targets = new Set(options.filter(action => action.kind === ActionKind.Block && action.source === this.selectedBlocker.id)
                .map(action => action.target));
            for (const attacker of attackers.keys()) if (targets.has(attacker.id)) this.legalTargets.add(attacker);
        }

        for (const attacker of attackers.keys()) {
            if (!this.attackNumbers.has(attacker))
                this.attackNumbers.set(attacker, this.attackNumbers.size + 1);
        }
        const targets = attacking && this.choosingDefender ? options.filter(action =>
            action.kind === ActionKind.Attack && action.source === this.choosingDefender.id) : [];
        if (!targets.length) this.choosingDefender = undefined;
        this.clearDefenderAreas();
        this.defenders.hidden = !targets.length;
        this.defenders.replaceChildren(...targets.map(action => {
            const button = document.createElement("button");
            const defender = boardGame().players[action.target];
            button.textContent = `Attack ${defender.name}`;
            const select = () => {
                this.choosingDefender = undefined;
                action.select();
                this.sync();
            };
            button.onclick = select;
            this.defenderAreas.push(this.root.playerToUIPlayer.get(defender).addTargetArea(select));
            return button;
        }));
        this.updateCards();

        this.panel.hidden = !declaring && !damageChoice;
        this.removeBlock.hidden = !declaring || !this.selectedBlocker || !blockers.has(this.selectedBlocker);
        this.removeBlock.textContent = blockers.get(this.selectedBlocker)?.size > 1 ? 'Remove blocks' : 'Remove block';
        this.bandList.hidden = !attacking || this.formingBand;
        this.formBand.hidden = !attacking || (!this.formingBand && this.formBand.disabled);
        this.cancelBand.hidden = !attacking || !this.formingBand;
        this.confirm.hidden = !declaring || this.formingBand;
        this.endTurn.hidden = !attacking || this.formingBand || !canRequestEndTurn();
        this.damageForm.hidden = !damageChoice;
        this.syncDamageChoice(damageChoice);
        if (!declaring)
            return;

        const limit = boardCombat().declarationLimit(attacking ? CombatDeclarationKind.Attack : CombatDeclarationKind.Block);
        const capped = Number.isFinite(limit);
        const count = attacking ? attackers.size : [...blockers].reduce((total, [blocker, targets]) =>
            total + (blocker.controller === actor ? (capped ? Number(targets.size > 0) : targets.size) : 0), 0);
        const noun = attacking ? 'attacker' : 'block';
        this.heading.textContent = this.formingBand ? 'Form attacking band' : Step.toString(step);
        const selection = this.formingBand ? `${this.bandSelection.count} in this band`
            : capped ? `${count} of ${limit} ${attacking ? 'attackers' : 'blockers'} selected`
            : `${count} ${noun}${count === 1 ? '' : 's'} selected`;
        this.status.textContent = `${actor?.name ?? '—'} · ${selection}`;
        this.confirm.textContent = count ? (attacking ? 'Confirm attackers' : 'Confirm blocks') : (attacking ? 'No attacks' : 'No blocks');
        this.confirm.disabled = !!this.choosingDefender || !options.some(action => action.kind === ActionKind.Confirm);
        if (attacking) {
            this.instruction.textContent = this.choosingDefender ? `Click the player ${this.choosingDefender.displayName} should attack. Esc cancels.` : this.formingBand
                ? 'Choose which attackers join this band. Up to one can lack banding.'
                : this.confirm.disabled && capped ? 'Select attackers that satisfy as many requirements as the limit allows.'
                : this.confirm.disabled ? 'Select every creature required to attack.' : 'Select highlighted creatures to attack.';
        } else if (this.selectedBlocker) {
            this.instruction.textContent = `Click a highlighted attacker for ${this.selectedBlocker.displayName} to block. Esc cancels selection.`;
        } else if (this.confirm.disabled) {
            this.instruction.textContent = capped ? 'Assign blockers that satisfy as many requirements as the limit allows.'
                : 'Assign every required block before confirming.';
        } else {
            this.instruction.textContent = 'Click a blue creature to block, then choose its attacker. Select an assigned blocker to edit it.';
        }
    }

    private syncBandControls(decision: ReturnType<typeof actionMenu>["bands"]) {
        const bands = boardCombat().attackingBands;
        const groups = bands.map(band => [...band]);
        const members = new Set(groups.flat());
        const available = [...boardCombat().attackingCreatures.keys()].filter(attacker => !members.has(attacker));
        const canFormBand = (members: readonly Permanent[]) => decision?.canSubmit([...groups, members].map(group => group.map(card => card.id)));

        this.formBand.textContent = this.formingBand ? 'Create band' : 'Form band';
        if (this.formingBand) {
            const chosen = this.bandSelection.selection.filter(card => available.includes(card));
            const selectable = available.filter(attacker => !chosen.length || chosen.includes(attacker) || canFormBand([...chosen, attacker]));
            this.bandSelection.setCards(selectable, chosen);
            this.formBand.disabled = chosen.length < 2 || !canFormBand(chosen);
        } else {
            this.formBand.disabled = available.length < 2 || !available.some(attacker => canFormBand([attacker]));
        }

        this.bandList.replaceChildren(...groups.map((group, index) => {
            const button = document.createElement('button');
            button.textContent = `Disband ${index + 1}`;
            button.setAttribute('aria-label', `Disband ${index + 1} (${group.map(card => card.displayName).join(', ')})`);
            button.addEventListener('click', () => {
                const current = actionMenu()?.bands;
                const remaining = groups.filter((_, i) => i !== index).map(group => group.map(card => card.id));
                if (current?.canSubmit(remaining)) {
                    current.submit(remaining);
                    this.sync();
                    this.root.focusCardSelection();
                }
            });
            return button;
        }));
    }

    private clearDefenderAreas() {
        for (const area of this.defenderAreas.splice(0)) area.destroy({ children: true });
    }

    private syncDamageChoice(choice?: CombatDamageChoice) {
        if (this.displayedDamageChoice === choice)
            return;

        this.displayedDamageChoice = choice;
        this.damageForm.replaceChildren();
        this.damageForm.onsubmit = null;
        if (!choice)
            return;

        const decision = boardGame().currentDecision(choice.player);
        if (decision?.kind !== DecisionKind.CombatDamage) return;
        this.heading.textContent = 'Assign combat damage';
        this.status.textContent = `${choice.player.name} · ${this.combatantName(choice.source)}`;
        const hasDefender = choice.recipients.some(recipient => recipient instanceof Player);
        this.instruction.textContent = hasDefender
            ? `Assign ${choice.total} damage. To assign damage to the defending player, all blockers must be assigned lethal damage.`
            : `Divide ${choice.total} damage among these creatures.`;
        if (choice.reassign)
            this.instruction.textContent += ' Reassign damage because a shared blocker received less than lethal in the previous assignment.';

        const inputs = choice.recipients.map(recipient => {
            const input = document.createElement('input');
            input.type = 'number';
            input.min = '0';
            input.max = String(choice.total);
            input.step = '1';
            input.required = true;
            input.value = '0';
            const label = document.createElement('label');
            label.append(recipient instanceof Player ? `Defending player ${recipient.id}` : this.combatantName(recipient), input);
            this.damageForm.append(label);
            return input;
        });

        const progress = document.createElement('p');
        progress.setAttribute('aria-live', 'polite');
        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.textContent = 'Confirm damage';

        const update = () => {
            const amounts = inputs.map(input => input.valueAsNumber);
            const assigned = amounts.reduce((total, amount) => total + (amount || 0), 0);
            progress.textContent = `${assigned} of ${choice.total} assigned`;
            submit.disabled = !boardGame().canSubmitDecision(decision.chooser, decision.id, amounts);
        };
        for (const input of inputs)
            input.addEventListener('input', update);
        this.damageForm.append(progress, submit);
        this.damageForm.onsubmit = event => {
            event.preventDefault();
            if (!submit.disabled)
                boardGame().submitDecision(decision.chooser, decision.id, inputs.map(input => input.valueAsNumber));
        };
        update();
        inputs[0].focus();
    }

    private combatantName(permanent: Permanent) {
        return this.attackNumbers.has(permanent)
            ? `${permanent.displayName} (attack ${this.attackNumbers.get(permanent)})`
            : `${permanent.displayName} (blocker ${this.blockNumbers.get(permanent)})`;
    }

    private updateCards() {
        const attackers = boardCombat().attackingCreatures;
        const choice = boardGame().pendingCombatDamageChoice;
        const bandNumbers = new Map<Permanent, number>();
        const bands = boardCombat().attackingBands;
        bands.forEach((band, index) => {
            for (const member of band)
                bandNumbers.set(member, index + 1);
        });
        if (this.formingBand) {
            for (const member of this.bandSelection.selection)
                bandNumbers.set(member, bands.length + 1);
        }

        this.blockLinks = [...boardCombat().blockRelationships()];
        const blockedAttackers = new Map<Permanent, Permanent[]>();
        for (const [blocker, attacker] of this.blockLinks) {
            const targets = blockedAttackers.get(blocker) ?? [];
            targets.push(attacker);
            blockedAttackers.set(blocker, targets);
            if (!this.blockNumbers.has(blocker))
                this.blockNumbers.set(blocker, this.blockNumbers.size + 1);
        }
        const shown = new Set<UICard>();

        for (const permanent of new Set([...this.eligible, ...attackers.keys(), ...blockedAttackers.keys()])) {
            const view = this.root.getCardView(permanent);
            if (!view?.parent)
                continue;

            const target = boardCombat().blockingCreatures.get(permanent)?.values().next().value
                ?? blockedAttackers.get(permanent)?.[0];
            const role = attackers.has(permanent) ? 'attack' : target ? 'block' : null;
            let colour = role === 'block' ? BLOCK_COLOUR : null;
            if (this.legalTargets.has(permanent) || choice?.recipients.includes(permanent))
                colour = TARGET_COLOUR;
            else if (this.selectedBlocker === permanent)
                colour = BLOCK_COLOUR;
            else if (this.eligible.has(permanent) && !role && !this.selectedBlocker && boardGame().currentStepIndex === StepIndex.DeclareBlockers)
                colour = ELIGIBLE_BLOCK_COLOUR;

            const destination = role === "attack" ? this.root.playerToUIPlayer.get(attackers.get(permanent)).targetAnchor
                : this.root.getCardView(target);
            view.setCombatDisplay(role, colour, destination);
            shown.add(view);
        }

        for (const view of this.highlighted) {
            if (!shown.has(view))
                view.setCombatDisplay(null);
        }
        this.highlighted.clear();
        for (const view of shown)
            this.highlighted.add(view);

        for (const badge of this.badges.values())
            badge.destroy({ children: true });
        this.badges.clear();
        for (const link of this.links.removeChildren())
            link.destroy();

        const captions = new Map<Permanent, { lines: string[]; colour: number }>();
        for (const attacker of attackers.keys()) {
            const number = this.attackNumbers.get(attacker);
            const band = bandNumbers.get(attacker);
            const legal = this.legalTargets.has(attacker);
            const label = `${legal ? 'Block attack' : 'Attack'} ${number}${band ? ` - Band ${band}` : ''}`;
            captions.set(attacker, { lines: [boardGame().players.length > 2 ? `${label} → ${attackers.get(attacker).name}` : label], colour: legal ? TARGET_COLOUR : ATTACK_COLOUR });
        }
        for (const [blocker, targets] of blockedAttackers) {
            const number = this.blockNumbers.get(blocker);
            const attacks = targets.map(attacker => this.attackNumbers.get(attacker)).join(', ');
            const label = this.selectedBlocker === blocker ? `Editing blocker ${number}` : `Blocker ${number} · ${attacks}`;
            captions.set(blocker, { lines: [label], colour: BLOCK_COLOUR });
        }
        this.blockLinks.forEach(() => this.links.addChild(new PIXI.Graphics()));
        if (this.selectedBlocker && !blockedAttackers.has(this.selectedBlocker))
            captions.set(this.selectedBlocker, { lines: ['Choose target'], colour: BLOCK_COLOUR });

        for (const group of boardCombat().labels) {
            for (const [permanent, label] of group) {
                if (permanent.retired) continue;
                const caption = captions.get(permanent);
                if (caption) caption.lines.push(label);
                else captions.set(permanent, { lines: [label], colour: LABEL_COLOUR });
            }
        }
        for (const [permanent, { lines, colour }] of captions)
            this.addBadge(permanent, lines.join('\n'), colour);
    }

    private addBadge(permanent: Permanent, label: string, colour: number) {
        const badge = new PIXI.Container();
        const text = new PIXI.Text({
            text: label,
            resolution: pixi.renderer.resolution,
            style: { fill: colour, fontFamily: 'system-ui', fontSize: 12, fontWeight: '700', align: 'center' },
        });
        text.anchor.set(0.5);
        const width = Math.ceil(text.width) + 18;
        const height = Math.max(22, Math.ceil(text.height) + 6);
        const background = new PIXI.Graphics().roundRect(-width / 2, -height / 2, width, height, 8)
            .fill(0x081b24).stroke({ color: colour, width: 1 });
        badge.addChild(background, text);
        this.overlay.addChild(badge);
        this.badges.set(permanent, badge);
    }

    @autobind
    private positionOverlay() {
        const source = this.choosingDefender ?? (this.legalTargets.size ? this.selectedBlocker : null);
        const view = source && this.root.getCardView(source);
        this.cursorArrow.visible = !!view?.parent;
        if (this.cursorArrow.visible)
            drawArrow(this.cursorArrow, view.getGlobalPosition(), this.root.mousePos, targetingArrowStyle);

        const attacks = boardCombat().attackingCreatures;
        const multiplayer = boardGame().players.length > 2;
        for (const [attacker, arrow] of this.attackArrows) {
            if (multiplayer && attacks.has(attacker)) continue;
            arrow.destroy();
            this.attackArrows.delete(attacker);
        }
        if (multiplayer) {
            // 802.3: Each attacking creature has its own declared defender.
            for (const [attacker, defender] of attacks) {
                const from = this.root.getCardView(attacker);
                const to = this.root.playerToUIPlayer.get(defender)?.targetAnchor;
                const previous = this.attackArrows.get(attacker);
                if (!from?.parent || !to) {
                    previous?.clear();
                    continue;
                }
                const arrow = previous ?? this.overlay.addChildAt(new PIXI.Graphics(), 0);
                if (!previous) this.attackArrows.set(attacker, arrow);
                drawArrow(arrow, (from.animationOffset ?? from).getGlobalPosition(), to.getGlobalPosition(), attackArrowStyle);
            }
        }

        for (const [permanent, badge] of this.badges) {
            const view = this.root.getCardView(permanent);
            badge.visible = Boolean(view?.parent);
            if (!badge.visible)
                continue;

            const bounds = view.art.getBounds();
            const bottomPlayer = this.root.playerToUIPlayer.get(permanent.controller)?.angle === 0;
            const offset = badge.height / 2;
            badge.position.set(bounds.x + bounds.width / 2, bottomPlayer ? bounds.y - offset : bounds.y + bounds.height + offset);
        }

        let index = 0;
        for (const [blocker, attacker] of this.blockLinks) {
            const link = this.links.children[index++];
            const from = this.badges.get(blocker);
            const to = this.badges.get(attacker);
            if (!link)
                break;

            if (!from?.visible || !to?.visible) {
                link.clear();
                continue;
            }

            const direction = Math.sign(to.y - from.y);
            const start = { x: from.x, y: from.y + (from.height / 2 + 1) * direction };
            const tip = { x: to.x, y: to.y - (to.height / 2 + 1) * direction };
            drawArrow(link, start, tip, {
                color: BLOCK_COLOUR, lineWidth: 2.5, arrowheadLength: 12, alpha: 0.85,
            });
        }
    }
}
