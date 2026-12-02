import playerActionManager from "@engine/actions/PlayerActionManager";
import { GameEvent_AddMana } from "@engine/events/GameEvent_AddMana";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { GameEvent_LoseMana } from "@engine/events/GameEvent_LoseMana";
import { GameEvent_GoToStep } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { type ManaAmount,type ManaCost,ManaColour,ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";
import { ManaPaymentSelection,ManaSelectionMode,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { StepIndex } from "@engine/Step";
import { addTestCard,startMainPhase } from "@engine/tests/testData";
import { CardType } from "~/defs";
import { cardData } from "~/index";

let player: Player;
const amount = (mana: string) => ManaUtility.parseManaString<ManaCost>(mana).slice(0, ManaColour.Generic) as ManaAmount;
const inHand = (name: string) => addTestCard(cardData.find(card => card.name === name), player, player.hand);
const event = gameEventManager.addEvent.bind(gameEventManager);

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    game.addPlayer([]);
    startMainPhase({ openingHandSize: 0 });
});

test("a selected payment spends matching restricted mana while leaving other deposits and ordinary mana available", () => {
    const serpent = inHand("Nafs Asp");
    const growth = inHand("Giant Growth");
    event(new GameEvent_AddMana(player, amount("{G}"), { cardType: CardType.Creature, cardSubtype: "Snake" }));
    event(new GameEvent_AddMana(player, amount("{G}{G}"), { cardType: CardType.Instant }));
    event(new GameEvent_AddMana(player, amount("{G}")));

    const cost = GameEvent_CheckManaCost.forSpell(serpent);
    const selection = new ManaPaymentSelection(player, () => true, undefined, ManaSelectionMode.Unrestricted);
    let selected: SelectedManaPayment;
    selection.choose(cost, serpent.name, payment => { selected = payment; });
    expect(selected?.spend).toEqual(amount("{G}"));
    expect(game.stack.spellCast(player, serpent, [], 0, undefined, { selectedMana: selected })).toBe(true);
    expect(player.manaPool[ManaColour.G]).toBe(3);
    expect(player.spendableMana()[ManaColour.G]).toBe(1);
    expect(player.spendableMana(GameEvent_CheckManaCost.forSpell(growth).spell)[ManaColour.G]).toBe(3);

    expect(playerActionManager.payManaCost(ManaUtility.parseManaString<ManaCost>("{G}"), player)).toBe(true);
    expect(playerActionManager.payManaCost(ManaUtility.parseManaString<ManaCost>("{1}"), player)).toBe(false);
});

test("a variable spell can use mana restricted by its announced mana value", () => {
    const hurricane = inHand("Hurricane");
    event(new GameEvent_AddMana(player, amount("{G}{G}{G}"), { cardName: "Hurricane", manaValueEquals: 3 }));
    expect(playerActionManager.canPayForSpell(hurricane, player)).toBe(false);
    const [cast] = playerActionManager.getCardActions(hurricane, player);
    cast.perform(player);
    const choice = game.pendingXChoice;
    expect(choice).toMatchObject({ max: 2 });
    choice.submit(player, 1);
    expect(game.pendingXChoice).toBe(choice);
    choice.submit(player, 2);
    expect(game.stack.objects.at(-1)).toMatchObject({ name: "Hurricane", chosenX: 2 });
    expect(player.manaPool).toEqual(amount(""));
});

test("both emptying the mana pool and ending a step discard restrictions along with the mana", () => {
    for (const clear of [new GameEvent_LoseMana(player), new GameEvent_GoToStep(StepIndex.End)]) {
        event(new GameEvent_AddMana(player, amount("{G}"), { cardType: CardType.Creature }));
        event(clear);
        expect(player.manaPool).toEqual(amount(""));
        event(new GameEvent_AddMana(player, amount("{G}")));
        expect(player.spendableMana()).toEqual(amount("{G}"));
        expect(playerActionManager.payManaCost(ManaUtility.parseManaString<ManaCost>("{G}"), player)).toBe(true);
    }
});
