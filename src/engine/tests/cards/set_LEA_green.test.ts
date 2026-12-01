import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { CounterKind } from "@engine/Counters";
import { GameEvent_Advance,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GoToStep } from "@engine/events";
import { ManaPaymentDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase,startTestGame } from "@engine/tests/testData";
import { BasicLandType,cardColours,CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

const definition = (name: string) => cardData.find(card => card.name === name);
let caster: Player;
let opponent: Player;

beforeEach(() => {
    Game.init();
    caster = game.addPlayer([]);
    opponent = game.addPlayer([]);
});

function permanent(name: string, owner = caster) {
    return addTestCard(definition(name), owner, owner.battlefield);
}

function inHand(name: string, owner = caster) {
    return addTestCard(definition(name), owner, owner.hand);
}

function enchant(name: string, target: Permanent) {
    const aura = inHand(name);
    expect(game.stack.spellCast(caster, aura, [target])).toBe(true);
    passPriorityRound();
    return caster.battlefield.objects.find(object => object.card === aura.card);
}

function activate(source: Permanent) {
    playerActionManager.getCardActions(source, caster)[0].perform(caster);
}

test("Berserk uses power at resolution and destroys a creature that attacks later that turn", () => {
    const bear = permanent("Grizzly Bears");
    startMainPhase();
    expect(game.stack.spellCast(caster, inHand("Berserk"), [bear])).toBe(true);
    expect(game.stack.spellCast(caster, inHand("Giant Growth"), [bear])).toBe(true);
    passPriorityRound();
    passPriorityRound();
    expect(bear).toMatchObject({ power: 10, toughness: 5 });
    expect(bear.hasKeyword(Keyword.Trample)).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(bear).perform(caster, [opponent]);
    gameEventManager.addEvent(new GameEvent_Advance(caster));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(caster.graveyard.objects.map(object => object.card)).toContain(bear.card);
});

test("Berserk grants trample at negative power and spares a creature that never attacked", () => {
    startMainPhase();
    const wall = permanent("Wall of Ice");
    enchant("Weakness", wall);
    expect(wall.power).toBe(-2);
    expect(game.stack.spellCast(caster, inHand("Berserk"), [wall])).toBe(true);
    passPriorityRound();
    expect(wall.power).toBe(-2); // CR 107.1b
    expect(wall.hasKeyword(Keyword.Trample)).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(caster.battlefield.objects).toContain(wall);
    gameEventManager.addEvent(new GameEvent_Cleanup(caster));
    expect(wall.hasKeyword(Keyword.Trample)).toBe(false);
});

test("Berserk can be cast before combat damage and is unavailable in the second main phase", () => {
    startMainPhase();
    permanent("Grizzly Bears");
    permanent("Forest");
    const berserk = inHand("Berserk");
    expect(berserk.canPlay()).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(berserk.canPlay()).toBe(false);
});

test.each(cardColours)("Birds of Paradise taps for one %s mana without using the stack", colour => {
    const birds = permanent("Birds of Paradise");
    startMainPhase();
    activate(birds);
    expect(game.pendingColourChoice.options).toEqual(cardColours);
    game.pendingColourChoice.submit(caster, colour);
    expect(caster.manaPool[ManaColour[colour]]).toBe(1);
    expect(birds.tapped).toBe(true);
    expect(game.stack.objects).toHaveLength(0);
});

test.each([ManaPaymentDecision.Pay, ManaPaymentDecision.Decline])("Force of Nature offers its controller the upkeep payment (%s)", decision => {
    startTestGame();
    permanent("Force of Nature");
    const forests = Array.from({ length: 4 }, () => permanent("Forest"));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    const choice = game.pendingManaPaymentChoice;
    expect(choice).toMatchObject({ player: caster, cost: "{G}{G}{G}{G}" });
    choice.submit(caster, decision);
    expect(forests.every(land => land.tapped === (decision === ManaPaymentDecision.Pay))).toBe(true);
    expect(caster.life).toBe(decision === ManaPaymentDecision.Pay ? 20 : 12);
    expect(opponent.life).toBe(20);
});

test("Fungusaur gains one counter per damage event, regardless of the amount", () => {
    startMainPhase();
    const fungusaur = permanent("Fungusaur");
    const source = permanent("Craw Wurm", opponent);
    expect(game.stack.spellCast(caster, inHand("Giant Growth"), [fungusaur])).toBe(true);
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_DealDamage(source, fungusaur, 3));
    expect(fungusaur.counters.has(CounterKind.PlusOnePlusOne)).toBe(false);
    passPriorityRound();
    expect(fungusaur.counters.get(CounterKind.PlusOnePlusOne)).toBe(1);
    expect(fungusaur).toMatchObject({ power: 6, toughness: 6, damageTaken: 3 });
});

test("Giant Growth gives the targeted creature +3/+3 until cleanup", () => {
    startMainPhase();
    const bear = permanent("Grizzly Bears", opponent);
    const growth = inHand("Giant Growth");
    expect(game.stack.spellCast(caster, growth, [permanent("Forest")])).toBe(false);
    expect(game.stack.spellCast(caster, growth, [bear])).toBe(true);
    passPriorityRound();
    expect(bear).toMatchObject({ power: 5, toughness: 5 });
    gameEventManager.addEvent(new GameEvent_Cleanup(caster));
    expect(bear).toMatchObject({ power: 2, toughness: 2 });
});

test("Hurricane deals X damage to flyers and both players, sparing creatures with only reach", () => {
    startMainPhase();
    const flyer = permanent("Air Elemental", opponent);
    const spider = permanent("Giant Spider");
    expect(game.stack.spellCast(caster, inHand("Hurricane"), [], 3)).toBe(true);
    passPriorityRound();
    expect([flyer.damageTaken, spider.damageTaken]).toEqual([3, 0]);
    expect([caster.life, opponent.life]).toEqual([17, 17]);
});

test("Ice Storm destroys a targeted land", () => {
    startMainPhase();
    const land = permanent("Bayou", opponent);
    const storm = inHand("Ice Storm");
    expect(game.stack.spellCast(caster, storm, [permanent("Grizzly Bears")])).toBe(false);
    expect(game.stack.spellCast(caster, storm, [land])).toBe(true);
    passPriorityRound();
    expect(opponent.graveyard.objects.map(object => object.card)).toContain(land.card);
});

test("Ley Druid can untap another player's land", () => {
    const druid = permanent("Ley Druid");
    startMainPhase();
    const land = permanent("Island", opponent);
    land.tapped = true;
    activate(druid);
    expect(game.pendingTargeter.validateTargets([druid])).toBe(false);
    game.pendingTargeter.onTargeted([land]);
    expect(druid.tapped).toBe(true);
    passPriorityRound();
    expect(land.tapped).toBe(false);
});

test("Lifeforce counters a black spell for two green mana", () => {
    startMainPhase();
    const lifeforce = permanent("Lifeforce");
    const black = inHand("Drudge Skeletons", opponent);
    expect(game.stack.spellCast(opponent, black)).toBe(true);
    const [blackSpell] = game.stack.objects;
    expect(game.stack.spellCast(opponent, inHand("Grizzly Bears", opponent))).toBe(true);
    const greenSpell = game.stack.objects.find(object => object !== blackSpell);
    caster.manaPool[ManaColour.G] = 2;
    activate(lifeforce);
    expect(game.pendingTargeter.validateTargets([greenSpell])).toBe(false);
    game.pendingTargeter.onTargeted([blackSpell]);
    passPriorityRound();
    expect(caster.manaPool[ManaColour.G]).toBe(0);
    expect(opponent.graveyard.objects.map(object => object.card)).toContain(black.card);
    expect(game.stack.objects).toEqual([greenSpell]);
});

test("Lifelace changes a spell to green and the permanent keeps the colour", () => {
    startMainPhase();
    expect(game.stack.spellCast(opponent, inHand("White Knight", opponent))).toBe(true);
    const spell = game.stack.objects[0];
    expect(game.stack.spellCast(caster, inHand("Lifelace"), [spell])).toBe(true);
    passPriorityRound();
    expect(spell).toMatchObject({ colours: new Set(["G"]) });
    passPriorityRound();
    expect(opponent.battlefield.objects[0].colours).toEqual(new Set(["G"]));
});

test("Llanowar Elves can pay for a green spell once summoning sickness wears off", () => {
    const elves = permanent("Llanowar Elves");
    startMainPhase();
    const sprites = inHand("Scryb Sprites");
    new PlayerActions.PlayCard(sprites).perform(caster);
    expect(elves.tapped).toBe(true);
    passPriorityRound();
    const fresh = permanent("Llanowar Elves");
    expect(fresh.canPayTapCost).toBe(false);
    expect(caster.battlefield.objects.map(object => object.card)).toContain(sprites.card);
});

test.each(["Wall of Brambles", "Regeneration"])("%s shields its creature from one destruction", name => {
    startMainPhase();
    const creature = permanent(name === "Regeneration" ? "Grizzly Bears" : name, name === "Regeneration" ? opponent : caster);
    const source = name === "Regeneration" ? enchant(name, creature) : creature;
    caster.manaPool[ManaColour.G] = 1;
    activate(source);
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_DestroyPermanent(creature));
    expect(creature.owner.battlefield.objects).toContain(creature);
    expect(creature.tapped).toBe(true);
    gameEventManager.addEvent(new GameEvent_DestroyPermanent(creature));
    expect(creature.owner.graveyard.objects.map(object => object.card)).toContain(creature.card);
});

test("Regrowth returns any card type from its controller's graveyard", () => {
    startMainPhase();
    const card = addTestCard(definition("Island"), caster, caster.graveyard);
    const theirs = addTestCard(definition("Island"), opponent, opponent.graveyard);
    const spell = inHand("Regrowth");
    expect(game.stack.spellCast(caster, spell, [theirs])).toBe(false);
    expect(game.stack.spellCast(caster, spell, [card])).toBe(true);
    passPriorityRound();
    expect(caster.hand.objects.map(object => object.card)).toContain(card.card);
    expect(opponent.graveyard.objects).toContain(theirs);
});

test("Shanodin Dryads has forestwalk", () => {
    const dryads = permanent("Shanodin Dryads");
    expect(AbilityPart_Landwalk.hasLandwalk(dryads, BasicLandType.Forest)).toBe(true);
});

test("Stream of Life gives the targeted player the announced X life", () => {
    startMainPhase();
    expect(game.stack.spellCast(caster, inHand("Stream of Life"), [opponent], 4)).toBe(true);
    passPriorityRound();
    expect([caster.life, opponent.life]).toEqual([20, 24]);
});

test.each([
    ["Tranquility", "Lifeforce", "Bad Moon", "Island"],
    ["Tsunami", "Tropical Island", "Underground Sea", "Bayou"],
])("%s destroys matching permanents on both sides", (name, own, enemy, other) => {
    startMainPhase();
    const mine = permanent(own);
    const theirs = permanent(enemy, opponent);
    const survivor = permanent(other);
    expect(game.stack.spellCast(caster, inHand(name))).toBe(true);
    passPriorityRound();
    expect(caster.graveyard.objects.map(object => object.card)).toContain(mine.card);
    expect(opponent.graveyard.objects.map(object => object.card)).toContain(theirs.card);
    expect(caster.battlefield.objects).toEqual([survivor]);
});

test("Wanderlust damages the enchanted creature's controller on their upkeep", () => {
    startMainPhase();
    enchant("Wanderlust", permanent("Grizzly Bears", opponent));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(game.currentTurnPlayer()).toBe(opponent);
    passPriorityRound();
    expect([caster.life, opponent.life]).toEqual([20, 19]);
});

test("Web adds two toughness and grants reach for as long as it is attached", () => {
    startMainPhase();
    const bear = permanent("Grizzly Bears", opponent);
    const web = enchant("Web", bear);
    expect(bear.hasKeyword(Keyword.Reach)).toBe(true);
    expect(bear).toMatchObject({ power: 2, toughness: 4 });
    moveTestCard(web, caster.graveyard);
    expect(bear.hasKeyword(Keyword.Reach)).toBe(false);
    expect(bear.toughness).toBe(2);
});

test("Aspect of Wolf splits its controller's Forests between power and toughness", () => {
    startMainPhase();
    const bear = permanent("Grizzly Bears", opponent);
    permanent("Forest", opponent);
    const aura = enchant("Aspect of Wolf", bear);
    expect(bear.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
    permanent("Forest");
    expect(bear.getPowerToughness()).toEqual({ power: 2, toughness: 3 });
    permanent("Tropical Island");
    expect(bear.getPowerToughness()).toEqual({ power: 3, toughness: 3 });
    const third = permanent("Bayou");
    expect(bear.getPowerToughness()).toEqual({ power: 3, toughness: 4 });
    moveTestCard(third, caster.graveyard);
    aura.controller = opponent;
    expect(bear.getPowerToughness()).toEqual({ power: 2, toughness: 3 });
    moveTestCard(aura, caster.graveyard);
    expect(bear.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
});

test("Gaea's Liege switches Forest counts only while it is a declared attacker", () => {
    permanent("Forest");
    permanent("Tropical Island");
    permanent("Forest", opponent);
    const card = inHand("Gaea's Liege");
    expect(card.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
    const liege = moveTestCard(card, caster.battlefield);
    startMainPhase();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(liege).perform(caster, [opponent]);
    expect(liege.power).toBe(2);
    gameEventManager.addEvent(new GameEvent_Advance(caster));
    expect(liege.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
    permanent("Bayou", opponent);
    permanent("Forest", opponent);
    expect(liege.getPowerToughness()).toEqual({ power: 3, toughness: 3 });
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(liege.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
});

test("Gaea's Liege turns a dual land into an animated Forest until that Liege leaves", () => {
    permanent("Forest");
    permanent("Forest", opponent);
    const liege = permanent("Gaea's Liege");
    const land = permanent("Underground Sea", opponent);
    permanent("Living Lands");
    startMainPhase();
    activate(liege);
    expect(game.pendingTargeter.validateTargets([liege])).toBe(false);
    game.pendingTargeter.onTargeted([land]);
    expect(liege.tapped).toBe(true);
    expect(land.hasType(CardType.Creature)).toBe(false);
    passPriorityRound();
    expect(land.subtypes).toEqual([BasicLandType.Forest]);
    expect(land.abilities.map(ability => ability.getRulesText())).toEqual(["{T}: Add {G}."]);
    expect(land.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
    liege.controller = opponent;
    expect(liege.power).toBe(2);
    expect(land.hasType(CardType.Creature)).toBe(true);
    const gone = moveTestCard(liege, caster.hand);
    moveTestCard(gone, caster.battlefield);
    expect(land.hasType(CardType.Creature)).toBe(false);
    expect(land.subtypes).toEqual([BasicLandType.Island, BasicLandType.Swamp]);
});

test("a Liege that leaves and returns before resolution never changes the target land", () => {
    permanent("Forest");
    const liege = permanent("Gaea's Liege");
    const island = permanent("Island");
    startMainPhase();
    activate(liege);
    game.pendingTargeter.onTargeted([island]);
    moveTestCard(moveTestCard(liege, caster.hand), caster.battlefield);
    passPriorityRound();
    expect(island.subtypes).toEqual([BasicLandType.Island]);
});

test("Living Lands animates both players' Forests and newly played Forests obey summoning sickness", () => {
    const forest = permanent("Forest");
    const dual = permanent("Tropical Island", opponent);
    const island = permanent("Island");
    startMainPhase();
    const enchantment = inHand("Living Lands");
    expect(game.stack.spellCast(caster, enchantment)).toBe(true);
    passPriorityRound();
    const fresh = permanent("Forest");
    for (const land of [forest, dual, fresh]) {
        expect(land.hasType(CardType.Creature)).toBe(true);
        expect(land.hasType(CardType.Land)).toBe(true);
        expect(land.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
        expect(land.colours.size).toBe(0);
    }
    expect(dual.subtypes).toEqual([BasicLandType.Forest, BasicLandType.Island]);
    expect(forest.canPayTapCost).toBe(true);
    expect(fresh.canPayTapCost).toBe(false);
    expect(island.hasType(CardType.Creature)).toBe(false);
    moveTestCard(caster.battlefield.objects.find(object => object.card === enchantment.card), caster.hand);
    expect(fresh.hasType(CardType.Creature)).toBe(false);
    expect(fresh.canPayTapCost).toBe(true);
});

test("Magical Hack changes the Liege's Forest count and future activations", () => {
    permanent("Forest");
    const island = permanent("Island");
    permanent("Tropical Island");
    const liege = permanent("Gaea's Liege");
    startMainPhase();
    activate(liege);
    game.pendingTargeter.onTargeted([island]);
    expect(game.stack.spellCast(caster, inHand("Magical Hack"), [liege])).toBe(true);
    passPriorityRound();
    game.pendingBasicLandTypeChoice.submit(caster, BasicLandType.Forest);
    game.pendingBasicLandTypeChoice.submit(caster, BasicLandType.Island);
    passPriorityRound();
    expect(island.subtypes).toEqual([BasicLandType.Forest]);
    expect(liege.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
    liege.tapped = false;
    activate(liege);
    game.pendingTargeter.onTargeted([island]);
    passPriorityRound();
    expect(island.subtypes).toEqual([BasicLandType.Island]);
    expect(liege.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
});
