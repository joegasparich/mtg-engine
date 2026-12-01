import type { PlayInstruction } from "@engine/CastingCost";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { PlayerAction } from "@engine/actions/PlayerAction";
import playerActionManager,{ ActionTarget } from "@engine/actions/PlayerActionManager";
import { GameEvent_CastSpell,GameEvent_PlayLand } from "@engine/events";
import { type AnnouncedNumberChoice,CardChoiceVisibility,ResolutionChoiceKind,type SpellModeChoice } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import type { CardObject } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { CardType } from "~/defs";
import { spellModeText } from "~/rulesWords";

export class PlayerAction_PlayCard extends PlayerAction {
    private mayDeclineManaAbilities = false;

    constructor(card: CardObject, private readonly instruction?: PlayInstruction) { super(card); }

    label() {
        return `Play ${this.object.name}`;
    }

    perform(player: Player) {
        if (!player || !this.canPlay(player)) return;

        if (this.object.hasType(CardType.Land)) {
            gameEventManager.addEvent(new GameEvent_PlayLand(player, this.object, this.instruction));
            return;
        }

        if (this.instruction && !game.infiniteMana) {
            const poolOnly = { ...this.instruction, allowManaSource: () => false };
            this.mayDeclineManaAbilities = !ManaUtility.canPay(GameEvent_CheckManaCost.forSpell(this.object), player.manaPool)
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
        const currentGame = game;
        const { definition, wordReplacements } = this.object.characteristics;
        const choice: SpellModeChoice = {
            kind: ResolutionChoiceKind.SpellMode, required: !!this.instruction,
            player,
            sourceName: this.object.name,
            options: definition.spellModes.map((modeDef, mode) => ({
                text: spellModeText(modeDef, wordReplacements),
                enabled: this.object.canChooseSpellMode(mode, this.instruction),
            })),
            submit: (actor, mode) => currentGame.submitResolutionChoice(choice, actor,
                () => mode === null ? !this.instruction : (choice.options[mode]?.enabled && this.object.canChooseSpellMode(mode, this.instruction) && canPay()),
                () => {
                    if (mode !== null && this.canPlay(player, mode))
                        this.chooseXOrTargets(player, mode);
                }),
        };
        currentGame.openResolutionChoice(choice);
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
        const currentGame = game;
        const choice: AnnouncedNumberChoice = {
            kind: ResolutionChoiceKind.SpellX, required: !!this.instruction,
            player,
            sourceName: this.object.name,
            max,
            submit: (actor, x) => currentGame.submitResolutionChoice(choice, actor,
                () => x === null ? !this.instruction : (Number.isSafeInteger(x) && x >= 0 && x <= max
                    && playerActionManager.canPayForSpell(this.object, player, x, this.instruction)
                    && this.object.withCastingX(x, () => this.object.getSpellTargeter(mode)?.hasLegalTargets() ?? true)),
                () => {
                    if (x !== null && this.canPlay(player, mode))
                        this.chooseTargets(player, x, mode);
                }),
        };
        currentGame.openResolutionChoice(choice);
    }

    private chooseTargets(player: Player, x: number, mode?: number) {
        const target = this.object.getSpellTargeter(mode);
        if (!target) {
            this.castSpell(player, x, [], mode);
            return;
        }
        target.chooseTargets(player, targets => {
            if (this.canPlay(player, mode))
                this.castSpell(player, x, targets, mode);
        }, {
            x, required: !!this.instruction,
            canPayForCount: count => playerActionManager.canPayForSpell(this.object, player, x, this.instruction, count),
        });
    }

    private canPlay(player: Player, mode?: number): boolean {
        return player === this.object.owner && this.object.zone === player.hand && this.object.canPlay(this.instruction)
            && (mode === undefined || this.object.canChooseSpellMode(mode, this.instruction));
    }

    private castSpell(player: Player, x: number, targets: readonly ActionTarget[], mode?: number) {
        if (!playerActionManager.canPayForSpell(this.object, player, x, this.instruction, targets.length))
            return;
        const mana = GameEvent_CheckManaCost.forSpell(this.object, x, targets.length);
        const cast = (card?: CardObject) => {
            const commit = (selectedMana?: SelectedManaPayment) => gameEventManager.addEvent(
                new GameEvent_CastSpell(player, this.object, targets, x, mode, { card, mana, selectedMana }, this.instruction));
            if (this.instruction && !game.infiniteMana)
                new ManaPaymentSelection(player, this.instruction.allowManaSource, card).choose(mana, this.object.name, commit, this.mayDeclineManaAbilities);
            else ManaPaymentSelection.offerForAutoPay(player, mana, this.object.name, commit, card);
        };
        const cost = this.object.getCastingCost(mode);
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
