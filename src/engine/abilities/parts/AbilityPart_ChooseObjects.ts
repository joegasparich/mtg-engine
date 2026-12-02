import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { selectObjectsFromZone,type ZoneSelection } from "@engine/abilities/ZoneSelection";
import { CardChoicePresentation,CardChoiceVisibility,type OptionalChoiceDetails,OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { CardObject,Permanent } from "@engine/GameObject";
import Player from "@engine/Player";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ChooseObjects extends AbilityPart_Effect {
    selection: ZoneSelection;
    attachmentFrom?: GrammarKey;
    player?: GrammarKey;
    count: number | GrammarKey = 1;
    anyNumber = false;
    autoChooseIfForced = false;
    saveAs: GrammarKey;
    prompt: string;
    optional?: Pick<OptionalChoiceDetails, "prompt" | "acceptLabel" | "declineLabel">;
    outSignal?: string;
    ifUnable?: string;

    perform() {
        const { ability, selection } = this;
        const player = this.player === undefined ? ability.controller ?? ability.source.controller
            : resolveAbilityGrammar(this.player, ability);
        const count = typeof this.count === "number" ? this.count : resolveAbilityGrammar(this.count, ability);
        const finish = (cards: readonly CardObject[], signal = this.outSignal) => {
            ability.slate[this.saveAs] = cards;
            if (signal)
                ability.fireSignal(signal);
        };
        if (!(player instanceof Player) || typeof count !== "number" || !Number.isSafeInteger(count) || count <= 0) {
            finish([], count === 0 ? this.outSignal : this.ifUnable);
            return;
        }

        const attachment = this.attachmentFrom && resolveAbilityGrammar(this.attachmentFrom, ability);
        // CR 303.4j, 608.2d: A choice to move an Aura can only offer legal attachments.
        const eligible = () => selectObjectsFromZone(ability, selection)
            .filter((object): object is CardObject => object instanceof CardObject && (!this.attachmentFrom
                || (attachment instanceof Permanent && attachment.zone?.kind === ZoneKind.Battlefield && attachment.canAttachTo(object))));
        const stillEligible = (card: CardObject) => eligible().includes(card);
        const sourceName = ability.source.name;
        if (this.anyNumber) {
            if (selection.zone !== ZoneKind.Battlefield)
                throw new Error("Choosing any number of objects requires a battlefield selection");
            const options = eligible();
            if (!options.length) return finish([]);
            // CR 608.2d: Choose the objects during resolution, including choosing zero.
            game.requestResolutionChoice({
                player, sourceName, prompt: this.prompt, options, minCount: 0, count: options.length,
                visibility: CardChoiceVisibility.Public, earlierChoices: [],
            }, finish, stillEligible);
            return;
        }

        const choose = (selected: readonly CardObject[] = []) => {
            const remaining = count - selected.length;
            const available = eligible().filter(card => !selected.includes(card));
            // CR 118.3, 118.12: A cost requiring an exact number cannot be paid in part.
            if (available.length < remaining || !selected.every(stillEligible)) {
                finish([], this.ifUnable);
                return;
            }
            if (this.autoChooseIfForced && remaining === available.length) {
                finish([...selected, ...available]);
                return;
            }
            const details = { player, sourceName, prompt: this.prompt, options: available };
            if (selection.zone === ZoneKind.Battlefield) {
                game.requestResolutionChoice({
                    ...details, count: remaining, visibility: CardChoiceVisibility.Public, earlierChoices: [],
                }, finish, stillEligible);
            } else {
                const hidden = selection.zone === ZoneKind.Hand || selection.zone === ZoneKind.Library;
                game.requestResolutionChoice({
                    ...details, count: 1 as const, presentation: selection.zone === ZoneKind.Hand
                        ? CardChoicePresentation.SingleCardOnBoard : CardChoicePresentation.SingleCardList,
                    ...(hidden ? { lookAtOptions: true, visibility: CardChoiceVisibility.Private }
                        : { visibility: CardChoiceVisibility.Public, earlierChoices: [] }),
                }, ([card]) => {
                    const cards = [...selected, card];
                    if (cards.length === count) finish(cards);
                    else choose(cards);
                }, stillEligible);
            }
        };

        if (this.optional && eligible().length >= count) {
            game.requestOptionalChoice({ player, sourceName, ...this.optional }, decision => {
                if (decision === OptionalDecision.Accept)
                    choose();
                else
                    finish([]);
            });
        } else {
            choose();
        }
    }
}
