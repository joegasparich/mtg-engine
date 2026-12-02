import Game,{ game } from "@engine/Game";
import { ManaColour,type ManaAmount,type ManaCost,ManaUtility } from "@engine/mana";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { readCardState } from "@engine/CardState";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { addTestCard,startMainPhase } from "@engine/tests/testData";
import { CardType,type AbilityDef } from "~/defs";
import { cardData } from "~/index";

const zero: ManaAmount = [0, 0, 0, 0, 0, 0];
const oneGreen: ManaAmount = [0, 0, 0, 0, 1, 0];
const twoBlack: ManaAmount = [0, 0, 2, 0, 0, 0];
const spellCost: ManaCost = [...twoBlack, 0];
const land = cardData.find(card => card.name === "Forest");

function manaAbility(output: string, cost?: string): AbilityDef {
    return { isManaAbility: true, parts: {
        AbilityPart_Activate_Tap: {},
        ...(cost && { AbilityPart_Activate_Mana: { cost } }),
        AbilityPart_Effect_AddMana: { target: "THIS.controller", mana: output },
    } };
}

beforeEach(() => Game.init());

test("automatic payment spends floating mana, then taps the land, rock and creature in order", () => {
    const player = game.addPlayer([]);
    const elves = addTestCard(cardData.find(card => card.name === "Llanowar Elves"), player, player.battlefield);
    const emerald = addTestCard(cardData.find(card => card.name === "Mox Emerald"), player, player.battlefield);
    const forest = addTestCard(land, player, player.battlefield);
    startMainPhase();
    player.manaPool[ManaColour.G] = 1;
    const cost: ManaCost = [...oneGreen, 0];
    for (const tapped of [[false, false, false], [true, false, false], [true, true, false], [true, true, true]]) {
        expect(playerActionManager.payManaCost(cost, player)).toBe(true);
        expect([forest.tapped, emerald.tapped, elves.tapped]).toEqual(tapped);
    }
});

test.each(["{2}", "{W}{U}"])("automatic payment covers %s with lands and leaves the rocks untapped", cost => {
    const player = game.addPlayer([]);
    const ring = addTestCard(cardData.find(card => card.name === "Sol Ring"), player, player.battlefield);
    const sapphire = addTestCard(cardData.find(card => card.name === "Mox Sapphire"), player, player.battlefield);
    const tundra = addTestCard(cardData.find(card => card.name === "Tundra"), player, player.battlefield);
    const plains = addTestCard(cardData.find(card => card.name === "Plains"), player, player.battlefield);
    startMainPhase();
    expect(playerActionManager.payManaCost(ManaUtility.parseManaString<ManaCost>(cost), player)).toBe(true);
    expect([tundra.tapped, plains.tapped, sapphire.tapped, ring.tapped]).toEqual([true, true, false, false]);
});

test("automatic payment uses a creature for a missing colour and leaves irrelevant sources untapped", () => {
    const player = game.addPlayer([]);
    const elves = addTestCard(cardData.find(card => card.name === "Llanowar Elves"), player, player.battlefield);
    const ring = addTestCard(cardData.find(card => card.name === "Sol Ring"), player, player.battlefield);
    const mountain = addTestCard(cardData.find(card => card.name === "Mountain"), player, player.battlefield);
    startMainPhase();
    expect(playerActionManager.payManaCost(ManaUtility.parseManaString<ManaCost>("{G}"), player)).toBe(true);
    expect([mountain.tapped, ring.tapped, elves.tapped]).toEqual([false, false, true]);
});

test("a chosen land can fund a second land's activation, which pays the spell", () => {
    const player = game.addPlayer([]);
    startMainPhase();
    const forest = addTestCard(land, player, player.battlefield);
    const filter = addTestCard({ ...land, subtypes: [], abilities: [manaAbility("{B}{B}", "{1}")] }, player, player.battlefield);
    const selection = new ManaPaymentSelection(player, source => source.hasType(CardType.Land));
    expect(selection.canPay(spellCost)).toBe(true);
    let plan: SelectedManaPayment;
    selection.choose(spellCost, "Test spell", selected => { plan = selected; });
    expect(plan.activations.map(a => a.permanent)).toEqual([forest, filter]);
    expect(plan.activations[1].spend).toEqual(oneGreen);
    expect(forest.tapped || filter.tapped).toBe(false);
    expect(selection.validate(spellCost, plan)).toBe(true);
    expect(playerActionManager.paySelectedMana(player, spellCost, plan, () => true)).toBe(true);
    expect(forest.tapped && filter.tapped).toBe(true);
    expect(player.manaPool).toEqual(zero);
});

test("exclusive tap abilities cannot be double-counted and surplus production cannot be floated", () => {
    const player = game.addPlayer([]);
    startMainPhase();
    addTestCard({ ...land, subtypes: [], abilities: [manaAbility("{B}{B}"), manaAbility("{G}")] }, player, player.battlefield);
    const selection = new ManaPaymentSelection(player, () => true);
    expect(selection.upperManaBound()).toEqual({ byType: [0, 0, 2, 0, 1, 0], total: 2 });
    expect(selection.canPay([...twoBlack, 0])).toBe(true);
    expect(selection.canPay([0, 0, 1, 0, 0, 0, 0])).toBe(false);
    expect(selection.canPay([0, 0, 1, 0, 1, 0, 0])).toBe(false);
});

test("a land can tap for one colour and then pay a separate sacrifice cost for another", () => {
    const player = game.addPlayer([]);
    startMainPhase();
    const source = addTestCard({ ...land, abilities: [{ isManaAbility: true, parts: {
        AbilityPart_Activate_Sacrifice: {},
        AbilityPart_Effect_AddMana: { target: "THIS.controller", mana: "{B}" },
    } }] }, player, player.battlefield);
    const selection = new ManaPaymentSelection(player, () => true);
    const cost: ManaCost = [0, 0, 1, 0, 1, 0, 0];
    expect(selection.upperManaBound().total).toBe(2);
    let plan: SelectedManaPayment;
    selection.choose(cost, "Test spell", selected => { plan = selected; });
    expect(plan.activations.map(a => a.ability.tapsSource)).toEqual([true, false]);
    expect(playerActionManager.paySelectedMana(player, cost, plan, () => true)).toBe(true);
    expect(player.graveyard.objects[0].card).toBe(source.card);
});

test("can choose a land even with floating mana and can choose which pool colour pays generic", () => {
    const player = game.addPlayer([]);
    startMainPhase();
    const forest = addTestCard(land, player, player.battlefield);
    player.manaPool[ManaColour.B] = 1;
    player.manaPool[ManaColour.U] = 1;
    const selection = new ManaPaymentSelection(player, () => true);
    const generic: ManaCost = [...zero, 1];
    let plan: SelectedManaPayment;
    selection.choose(generic, "Test spell", selected => { plan = selected; });
    const choice = game.pendingOptionChoice;
    expect(choice.options).toEqual(["Pay {U}", "Pay {B}", expect.stringContaining(forest.name)]);
    choice.submit(player, 2);
    expect(selection.validate(generic, { ...plan, spend: [0, 1, 0, 0, 0, 0] })).toBe(false);
    expect(selection.validate(generic, plan)).toBe(true);
    expect(playerActionManager.paySelectedMana(player, generic, plan, () => true)).toBe(true);
    expect(player.manaPool).toEqual([0, 1, 1, 0, 0, 0]);
});

test("a controlled player spends the land's mana and can float the mana produced by Mana Flare", () => {
    const player = game.addPlayer([]);
    startMainPhase();
    addTestCard(land, player, player.battlefield);
    addTestCard(cardData.find(card => card.name === "Mana Flare"), player, player.battlefield);
    const selection = new ManaPaymentSelection(player, source => source.hasType(CardType.Land));
    const cost: ManaCost = [...oneGreen, 0];
    let payment: SelectedManaPayment;
    selection.choose(cost, "Test spell", selected => { payment = selected; });
    expect(selection.validate(cost, payment)).toBe(true);
    expect(playerActionManager.paySelectedMana(player, cost, payment, () => true)).toBe(true);
    expect(player.manaPool).toEqual(oneGreen);
});

test("required white production can pay a red activation cost and the remaining red pip", () => {
    const player = game.addPlayer([]);
    startMainPhase();
    addTestCard(cardData.find(card => card.name === "Sunglasses of Urza"), player, player.battlefield);
    const plains = addTestCard({ ...land, subtypes: [], abilities: [manaAbility("{W}{W}")] }, player, player.battlefield);
    const filter = addTestCard({ ...land, subtypes: [], abilities: [manaAbility("{G}", "{R}")] }, player, player.battlefield);
    const cost: ManaCost = [0, 0, 0, 1, 1, 0, 0];
    const selection = new ManaPaymentSelection(player, () => true);
    let payment: SelectedManaPayment;
    selection.choose(cost, "Test spell", selected => { payment = selected; });
    expect(payment.activations.map(a => a.permanent)).toEqual([plains, filter]);
    expect(payment.activations[1].spend).toEqual([1, 0, 0, 0, 0, 0]);
    expect(payment.spend).toEqual([1, 0, 0, 0, 1, 0]);
    expect(selection.validate(cost, payment)).toBe(true);
    expect(playerActionManager.paySelectedMana(player, cost, payment, () => true)).toBe(true);
    expect(player.manaPool).toEqual(zero);
});

test("a coloured X bound includes all usable mana and reserves the fixed cost", () => {
    const player = game.addPlayer([]);
    startMainPhase();
    addTestCard(cardData.find(card => card.name === "Sunglasses of Urza"), player, player.battlefield);
    const spell = addTestCard({ ...land, types: [CardType.Sorcery], cost: "{X}{R}", xPaymentColour: "R" }, player, player.hand);
    player.manaPool[ManaColour.W] = 4;
    expect(playerActionManager.maxAffordableX(spell, player)).toBe(3);
});

test("a casting instruction spends newly produced restricted mana before older matching mana", () => {
    const player = game.addPlayer([]);
    startMainPhase();
    const narrow = { cardType: CardType.Artifact, anyOf: [{ cardType: CardType.Creature }] };
    const source = addTestCard({ ...land, subtypes: [], abilities: [{ isManaAbility: true, parts: {
        AbilityPart_Activate_Tap: {},
        AbilityPart_Effect_AddMana: { target: "THIS.controller", mana: "{C}{C}", spellRestriction: narrow },
    } }] }, player, player.battlefield);
    const unrestrictedArtifact = addTestCard(cardData.find(card => card.name === "Millstone"), player, player.hand);
    const artifactCreature = addTestCard({ ...cardData.find(card => card.name === "Yotian Soldier"), cost: "{2}" }, player, player.hand);
    const cost = GameEvent_CheckManaCost.forSpell(artifactCreature);
    player.addMana([0, 0, 0, 0, 0, 1], { cardType: CardType.Artifact });
    const selection = new ManaPaymentSelection(player, () => true);
    expect(selection.canPay(GameEvent_CheckManaCost.forSpell(unrestrictedArtifact))).toBe(false);
    let payment: SelectedManaPayment;
    selection.choose(cost, artifactCreature.name, selected => { payment = selected; });
    expect(payment.activations.map(activation => activation.permanent)).toEqual([source]);
    const required = selection.requiredSpend(cost, payment);
    expect(required).toEqual({ unrestricted: zero, restricted: [0, 0, 0, 0, 0, 2] });
    expect(playerActionManager.paySelectedMana(player, cost, payment, () => true, required)).toBe(true);
    expect(player.spendableMana(readCardState(unrestrictedArtifact))[ManaColour.Colourless]).toBe(1);
    expect(player.spendableMana()[ManaColour.Colourless]).toBe(0);
});
