import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import type { PlayInstruction } from "@engine/CastingCost";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { PlayerAction } from "@engine/actions/PlayerAction";
import playerActionManager,{ ActionTarget } from "@engine/actions/PlayerActionManager";
import { GameEvent_CastSpell,GameEvent_PlayLand } from "@engine/events";
import { CardChoiceVisibility,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import type { CardObject } from "@engine/GameObject";
import Player from "@engine/Player";
import { CardType } from "~/defs";
import { spellModeText } from "~/rulesWords";

export class PlayerAction_PlayCard extends PlayerAction {
    private mayDeclineManaAbilities = false;

    constructor(card: CardObject, private readonly instruction?: PlayInstruction) { super(card, card.def.priorityPhases); }

    label() {
        if (game.commander?.canCast(this.object.owner, this.object)) {
            const tax = game.commander.tax(this.object.card);
            return `Cast ${this.object.name} from the command zone${tax ? ` (+{${tax}})` : ""}`;
        }
        return `Play ${this.object.name}`;
    }

    perform(player: Player) {
        if (!player || !this.canPlay(player)) return;

        if (this.instruction?.faceDown) {
            this.castSpell(player, 0, []);
            return;
        }
        if (this.object.hasType(CardType.Land)) {
            gameEventManager.addEvent(new GameEvent_PlayLand(player, this.object, this.instruction));
            return;
        }

        if (this.instruction && !game.infiniteMana) {
            const poolOnly = { ...this.instruction, allowManaSource: () => false };
            const cost = GameEvent_CheckManaCost.forSpell(this.object.proposedSpell(this.instruction));
            this.mayDeclineManaAbilities = !GameEvent_CheckManaSpending.forPlayer(player).canPay(cost, player.spendableMana(cost.spell))
                || !this.object.canPlay(poolOnly);
        }
        if (this.object.def.spellModes)
            this.chooseMode(player);
        else
            this.chooseXOrTargets(player);
    }

    private chooseMode(player: Player) {
        const canPay = () => this.object.variableManaSymbols ? playerActionManager.maxAffordableX(this.object, player, this.instruction) >= 0
            : playerActionManager.canPayForSpell(this.object, player, 0, this.instruction);
        if (!canPay())
            return;

        // 601.2b–c: Announce the mode before X and any targets.
        const { definition, wordReplacements } = this.object.characteristics;
        game.requestModeChoice({
            player, sourceName: this.object.name, required: !!this.instruction,
            options: definition.spellModes.map((modeDef, mode) => ({
                text: spellModeText(modeDef, wordReplacements),
                enabled: this.object.canChooseSpellMode(mode, this.instruction),
            })),
        }, mode => {
            if (this.canPlay(player, mode)) this.chooseXOrTargets(player, mode);
        }, mode => this.object.canChooseSpellMode(mode, this.instruction) && canPay());
    }

    private chooseXOrTargets(player: Player, mode?: number) {
        if (this.object.variableManaSymbols)
            this.chooseX(player, mode);
        else
            this.chooseTargets(player, 0, mode);
    }

    private chooseX(player: Player, mode?: number) {
        const max = playerActionManager.maxAffordableX(this.object, player, this.instruction);
        if (max < 0)
            return;

        // 601.2b–c: Announce X before choosing targets.
        game.requestNumberChoice({ kind: ResolutionChoiceKind.X, required: !!this.instruction,
            player, sourceName: this.object.name, max }, x => {
            if (this.canPlay(player, mode)) this.chooseTargets(player, x, mode);
        }, x => playerActionManager.canPayForSpell(this.object, player, x, this.instruction)
            && this.object.withCastingX(x, () => this.object.getSpellTargeter(mode)?.hasLegalTargets() ?? true));
    }

    private chooseTargets(player: Player, x: number, mode?: number) {
        const target = this.object.getSpellTargeter(mode);
        if (!target) {
            this.castSpell(player, x, [], mode);
            return;
        }
        target.chooseTargets(player, targets => {
            this.object.withCastingX(x, () => target.chooseTargetDivision(player, targets, division => {
                if (this.canPlay(player, mode))
                    this.castSpell(player, x, targets, mode, division);
            }));
        }, {
            x, required: !!this.instruction,
            canPayForCount: count => playerActionManager.canPayForSpell(this.object, player, x, this.instruction, count),
        });
    }

    private canPlay(player: Player, mode?: number): boolean {
        return player === this.object.owner && this.object.canPlay(this.instruction)
            && (mode === undefined || this.object.canChooseSpellMode(mode, this.instruction));
    }

    private castSpell(player: Player, x: number, targets: readonly ActionTarget[], mode?: number, targetDivision?: readonly number[]) {
        if (!playerActionManager.canPayForSpell(this.object, player, x, this.instruction, targets.length))
            return;
        const proposed = this.object.proposedSpell(this.instruction);
        const mana = GameEvent_CheckManaCost.forSpell(proposed, x, targets.length);
        const cast = (card?: CardObject) => {
            const commit = (selectedMana?: SelectedManaPayment) => gameEventManager.addEvent(
                new GameEvent_CastSpell(player, this.object, targets, x, mode, { card, payMana: true, selectedMana, targetDivision }, this.instruction));
            if (this.instruction && !game.infiniteMana)
                ManaPaymentSelection.forInstruction(player, this.instruction, card).choose(mana, this.instruction.faceDown ? "Face-down creature" : this.object.name, commit, this.mayDeclineManaAbilities);
            else ManaPaymentSelection.offerForAutoPay(player, mana, this.object.name, commit, card,
                game.commander?.canCast(player, this.object) ? () => {} : undefined);
        };
        const cost = proposed.getCastingCost(mode);
        if (!cost) {
            cast();
            return;
        }

        const options = cost.options().filter(card => playerActionManager.canPayForSpell(this.object, player, x, this.instruction, targets.length, card));
        if (!options.length) return;
        game.requestResolutionChoice({
            sourceName: this.object.name, player, prompt: cost.prompt, options, count: 1,
            visibility: CardChoiceVisibility.Public, earlierChoices: [], cancellable: !this.instruction,
        }, ([card]) => cast(card), card => cost.options().includes(card));
    }
}
