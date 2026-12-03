import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { CounterKind } from "@engine/Counters";
import { DamageKind,GameEvent_Advance,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GoToStep,GameEvent_TapCard,GameEvent_UntapCard,GameRecordType,OptionalDecision } from "@engine/events";
import { ManaPaymentDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { chooseTriggerOrder, addTestCard,moveTestCard,passPriorityRound,startMainPhase,startTestGame,stockLibrary } from "@engine/tests/testData";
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

describe("Natural Selection", () => {
    test("the caster orders an opponent's top three, then decides whether that opponent shuffles", () => {
        startMainPhase();
        const [bottom, third, second, first] = stockLibrary(opponent, 4);
        const shuffle = vi.spyOn(opponent.library, "shuffle");
        const ownShuffle = vi.spyOn(caster.library, "shuffle");
        const spell = inHand("Natural Selection");
        expect(game.stack.spellCast(caster, spell, [permanent("Forest")])).toBe(false);
        expect(game.stack.spellCast(caster, spell, [opponent])).toBe(true);
        passPriorityRound();
        expect(game.pendingResolutionChoice.player).toBe(caster);
        game.pendingResolutionChoice.submit(caster, [second]);
        game.pendingResolutionChoice.submit(caster, [third]);
        expect(opponent.library.objects).toEqual([bottom, first, third, second]);
        const choice = game.pendingOptionChoice;
        expect(choice.player).toBe(caster);
        choice.submit(opponent, 1);
        expect(shuffle).not.toHaveBeenCalled();
        choice.submit(caster, 1);
        expect(shuffle).toHaveBeenCalledTimes(1);
        expect(ownShuffle).not.toHaveBeenCalled();
        expect(caster.graveyard.objects.at(-1)?.card).toBe(spell.card);
    });

    test.each([0, 1, 2])("can target its caster with %i cards left in the library", count => {
        startMainPhase();
        const cards = stockLibrary(caster, count);
        const shuffle = vi.spyOn(caster.library, "shuffle");
        expect(game.stack.spellCast(caster, inHand("Natural Selection"), [caster])).toBe(true);
        passPriorityRound();
        if (count > 0) {
            expect(game.pendingResolutionChoice.options).toEqual([...cards].reverse());
            game.pendingResolutionChoice.submit(caster, [cards[0]]);
            expect(caster.library.getTopCard()).toBe(cards[0]);
        }
        const choice = game.pendingOptionChoice;
        expect(choice.options).toEqual(["Keep this order", "Shuffle"]);
        choice.submit(caster, count === 0 ? 1 : 0);
        expect(shuffle).toHaveBeenCalledTimes(count === 0 ? 1 : 0);
        expect(game.stack.objects).toHaveLength(0);
    });
});

function activate(source: Permanent) {
    playerActionManager.getCardActions(source, caster)[0].perform(caster);
}

describe("Verduran Enchantress", () => {
    test("the optional draw resolves even after the enchantment is countered and the Enchantress leaves", () => {
        startMainPhase();
        const enchantress = permanent("Verduran Enchantress");
        const [top] = stockLibrary(caster);
        const aura = inHand("Instill Energy");
        expect(game.stack.spellCast(caster, aura, [enchantress])).toBe(true);
        expect(game.stack.objects).toMatchObject([{ card: aura.card }, { source: enchantress }]);
        expect(game.pendingOptionChoice).toBeNull();

        expect(game.stack.spellCast(opponent, inHand("Counterspell", opponent), [game.stack.objects[0]])).toBe(true);
        passPriorityRound();
        expect(caster.graveyard.objects.at(-1)?.card).toBe(aura.card);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(enchantress));
        passPriorityRound();
        const choice = game.pendingOptionChoice;
        expect(choice).toMatchObject({ player: caster, options: ["Draw a card", "Decline"] });
        choice.submit(opponent, 0);
        expect(game.pendingOptionChoice).toBe(choice);
        choice.submit(caster, 0);
        expect(caster.hand.objects.map(card => card.card)).toEqual([top.card]);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("each Enchantress offers its own draw for a single enchantment spell", () => {
        startMainPhase();
        permanent("Verduran Enchantress");
        permanent("Verduran Enchantress");
        stockLibrary(caster, 2);
        const enchantment = inHand("Fastbond");
        expect(game.stack.spellCast(caster, enchantment)).toBe(true);
        chooseTriggerOrder();
        expect(game.stack.objects).toHaveLength(3);
        passPriorityRound();
        game.pendingOptionChoice.submit(caster, 1);
        expect(caster.hand.objects).toHaveLength(0);
        passPriorityRound();
        game.pendingOptionChoice.submit(caster, 0);
        expect(caster.hand.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.battlefield.objects.at(-1)?.card).toBe(enchantment.card);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("ignores other spell types, opponents' casts, and enchantments put directly onto the battlefield", () => {
        startMainPhase();
        permanent("Verduran Enchantress");
        permanent("Fastbond");
        expect(game.stack.spellCast(caster, inHand("Grizzly Bears"))).toBe(true);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(game.stack.spellCast(opponent, inHand("Fastbond", opponent))).toBe(true);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(game.stack.objects).toHaveLength(0);
    });
});

describe("Wild Growth", () => {
    test("enchanting an opponent's land gives its controller the extra green immediately", () => {
        startMainPhase();
        const island = permanent("Island", opponent);
        const growth = inHand("Wild Growth");
        expect(game.stack.spellCast(caster, growth, [permanent("Grizzly Bears")])).toBe(false);
        expect(game.stack.spellCast(caster, growth, [island])).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_Advance(caster));
        playerActionManager.getCardActions(island, opponent)[0].perform(opponent);
        expect(opponent.manaPool).toEqual([0, 1, 0, 0, 1, 0]);
        expect(caster.manaPool[ManaColour.G]).toBe(0);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("autopay counts one green per attached copy, and a nonmana tap produces none", () => {
        startMainPhase();
        const mountain = permanent("Mountain");
        const enchantress = inHand("Verduran Enchantress");
        enchant("Wild Growth", mountain);
        expect(playerActionManager.canPayForSpell(enchantress, caster)).toBe(false);
        enchant("Wild Growth", mountain);
        gameEventManager.addEvent(new GameEvent_TapCard(mountain));
        expect(caster.manaPool[ManaColour.G]).toBe(0);
        gameEventManager.addEvent(new GameEvent_UntapCard(mountain));
        expect(playerActionManager.canPayForSpell(enchantress, caster)).toBe(true);
        new PlayerActions.PlayCard(enchantress).perform(caster);
        expect(mountain.tapped).toBe(true);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(game.stack.objects).toMatchObject([{ card: enchantress.card }]);
    });
});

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

test("autopay chooses the missing colour from Birds of Paradise during casting", () => {
    const birds = permanent("Birds of Paradise");
    const islands = Array.from({ length: 3 }, () => permanent("Island"));
    const plains = permanent("Plains");
    startMainPhase();
    const angel = inHand("Serra Angel");
    islands[2].tapped = true;

    expect(playerActionManager.canPayForSpell(angel, caster)).toBe(false);
    islands[2].tapped = false;
    const [cast] = playerActionManager.getCardActions(angel, caster);
    expect(cast).toBeTruthy();
    cast.perform(caster);

    expect(game.pendingResolutionChoice).toBeNull();
    expect([birds, ...islands, plains].every(source => source.tapped)).toBe(true);
    expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
    expect(game.stack.objects).toMatchObject([{ card: angel.card }]);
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

describe("Instill Energy", () => {
    test("a newly enchanted creature can attack immediately and still cannot pay a tap cost", () => {
        startMainPhase();
        const elves = permanent("Llanowar Elves");
        const other = permanent("Grizzly Bears");
        const aura = enchant("Instill Energy", elves);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        expect(elves.hasKeyword(Keyword.Haste)).toBe(false);
        expect(elves.abilities[0].canActivate()).toBe(false);
        expect(CombatManager.canAttack(other)).toBe(false);
        expect(CombatManager.canAttack(elves)).toBe(true);
        aura.attachedTo = other;
        expect(CombatManager.canAttack(elves)).toBe(false);
        new PlayerActions.DeclareAttacker(other).perform(caster, [opponent]);
        gameEventManager.addEvent(new GameEvent_Advance(caster));
        expect(other.tapped).toBe(true);
    });

    test("each Aura can untap an opponent's creature once during its own controller's turn", () => {
        startMainPhase();
        const bear = permanent("Grizzly Bears", opponent);
        const first = enchant("Instill Energy", bear);
        const second = enchant("Instill Energy", bear);
        bear.tapped = true;
        activate(first);
        expect(bear.tapped).toBe(true);
        expect(playerActionManager.getCardActions(first, caster)).toHaveLength(0);
        expect(playerActionManager.getCardActions(second, caster)).toHaveLength(1);
        passPriorityRound();
        expect(bear.tapped).toBe(false);

        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.currentTurnPlayer()).toBe(opponent);
        expect(first.abilities.find(ability => ability.activatable).canActivate()).toBe(false);
        expect(playerActionManager.getCardActions(second, opponent)).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.currentTurnPlayer()).toBe(caster);
        expect(playerActionManager.getCardActions(first, caster)).toHaveLength(1);
    });

    test("a pending untap uses the Aura's last attachment if it leaves the battlefield", () => {
        startMainPhase();
        const original = permanent("Grizzly Bears");
        const next = permanent("Llanowar Elves");
        const aura = enchant("Instill Energy", original);
        original.tapped = next.tapped = true;
        activate(aura);
        aura.attachedTo = next;
        moveTestCard(aura, caster.graveyard);
        passPriorityRound();
        expect(original.tapped).toBe(true);
        expect(next.tapped).toBe(false);
    });
});

describe("Kudzu", () => {
    test("tapping for mana triggers destruction, then the land's last controller can move Kudzu", () => {
        startMainPhase();
        const land = permanent("Forest");
        const next = permanent("Island");
        const protectedLand = permanent("Plains", opponent);
        enchant("Consecrate Land", protectedLand);
        const kudzu = enchant("Kudzu", land);
        activate(land);
        expect(caster.manaPool[ManaColour.G]).toBe(1);
        expect(game.stack.objects).toHaveLength(1);
        land.controller = opponent;
        passPriorityRound();
        expect(caster.graveyard.objects.map(card => card.card)).toContain(land.card);
        expect(caster.battlefield.objects).toContain(kudzu);
        expect(game.pendingOptionalChoice.player).toBe(opponent);
        game.pendingOptionalChoice.submit(opponent, OptionalDecision.Accept);
        const choice = game.pendingResolutionChoice;
        expect(choice.options).toEqual([next]);
        choice.submit(opponent, [protectedLand]);
        expect(game.pendingResolutionChoice).toBe(choice);
        choice.submit(opponent, [next]);
        expect(kudzu.attachedTo).toBe(next);
        expect(kudzu.controller).toBe(caster);

        const spare = permanent("Mountain");
        gameEventManager.addEvent(new GameEvent_TapCard(next));
        passPriorityRound();
        expect(game.pendingOptionalChoice.player).toBe(caster);
        game.pendingOptionalChoice.submit(caster, OptionalDecision.Decline);
        expect(caster.graveyard.objects.map(card => card.card)).toEqual(expect.arrayContaining([next.card, kudzu.card]));
        expect(caster.battlefield.objects).toContain(spare);
    });

    test("the land can survive destruction and its controller can still move Kudzu", () => {
        startMainPhase();
        const indestructible = permanent("Forest", opponent);
        indestructible.grantAbility({ keyword: Keyword.Indestructible, parts: {} }, indestructible);
        const next = permanent("Mountain");
        const kudzu = enchant("Kudzu", indestructible);
        gameEventManager.addEvent(new GameEvent_TapCard(indestructible));
        passPriorityRound();
        expect(opponent.battlefield.objects).toContain(indestructible);
        game.pendingOptionalChoice.submit(opponent, OptionalDecision.Accept);
        game.pendingResolutionChoice.submit(opponent, [next]);
        expect(kudzu.attachedTo).toBe(next);
    });

    test("removing Kudzu leaves its pending destruction trigger intact", () => {
        startMainPhase();
        const land = permanent("Island", opponent);
        permanent("Forest");
        const kudzu = enchant("Kudzu", land);
        gameEventManager.addEvent(new GameEvent_TapCard(land));
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(kudzu));
        passPriorityRound();
        expect(opponent.graveyard.objects.map(card => card.card)).toContain(land.card);
        expect(caster.graveyard.objects.map(card => card.card)).toContain(kudzu.card);
        expect(game.hasPendingPlayerInput).toBe(false);
    });

    test("Kudzu goes to the graveyard when no legal land remains", () => {
        startMainPhase();
        const land = permanent("Forest");
        const kudzu = enchant("Kudzu", land);
        gameEventManager.addEvent(new GameEvent_TapCard(land));
        passPriorityRound();
        expect(game.hasPendingPlayerInput).toBe(false);
        expect(caster.graveyard.objects.map(card => card.card)).toEqual([land.card, kudzu.card]);
    });
});

describe("Living Artifact", () => {
    test("stores damage dealt to the Aura's controller, even when enchanting an opponent's artifact", () => {
        startMainPhase();
        const prism = permanent("Celestial Prism", opponent);
        const bear = permanent("Grizzly Bears");
        expect(game.stack.spellCast(caster, inHand("Living Artifact"), [bear])).toBe(false);
        const aura = enchant("Living Artifact", prism);
        gameEventManager.performSimultaneous([
            new GameEvent_DealDamage(prism, caster, 2),
            new GameEvent_DealDamage(bear, caster, 1),
            new GameEvent_DealDamage(bear, opponent, 4),
        ]);
        game.checkState();
        expect(game.stack.objects).toHaveLength(1);
        expect(aura.counters.size).toBe(0);
        passPriorityRound();
        expect(aura.counters.get(CounterKind.Vitality)).toBe(3);
        expect(prism.counters.size).toBe(0);
        expect(game.stack.spellCast(caster, inHand("Fog"))).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_DealDamage(bear, caster, 2, DamageKind.Combat));
        expect(game.stack.objects).toHaveLength(0);
        expect(caster.life).toBe(17);
    });

    test.each([OptionalDecision.Accept, OptionalDecision.Decline])("offers one counter for one life on its controller's upkeep (%s)", decision => {
        startMainPhase();
        const prism = permanent("Celestial Prism", opponent);
        const aura = enchant("Living Artifact", prism);
        gameEventManager.addEvent(new GameEvent_DealDamage(prism, caster, 3));
        passPriorityRound();
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.currentTurnPlayer()).toBe(opponent);
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        passPriorityRound();
        const choice = game.pendingOptionalChoice;
        expect(choice.player).toBe(caster);
        choice.submit(opponent, decision);
        expect(game.pendingOptionalChoice).toBe(choice);
        choice.submit(caster, decision);
        expect(aura.counters.get(CounterKind.Vitality)).toBe(decision === OptionalDecision.Accept ? 2 : 3);
        expect(caster.life).toBe(decision === OptionalDecision.Accept ? 18 : 17);
        expect(opponent.life).toBe(20);
    });

    test("an empty Aura triggers at upkeep and can spend a counter gained in response", () => {
        startMainPhase();
        const prism = permanent("Celestial Prism");
        const aura = enchant("Living Artifact", prism);
        game.addExtraTurn(caster);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        gameEventManager.addEvent(new GameEvent_DealDamage(prism, caster, 1));
        passPriorityRound();
        passPriorityRound();
        game.pendingOptionalChoice.submit(caster, OptionalDecision.Accept);
        expect(aura.counters.size).toBe(0);
        expect(caster.life).toBe(20);
    });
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

function declareAttackers(...attackers: Permanent[]) {
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attackers)
        new PlayerActions.DeclareAttacker(attacker).perform(caster, [opponent]);
    gameEventManager.addEvent(new GameEvent_Advance(caster));
}

test("Fog prevents first strike, trample, and blocker damage until cleanup", () => {
    const archers = permanent("Elvish Archers");
    const mammoth = permanent("War Mammoth");
    const blocker = permanent("Grizzly Bears", opponent);
    startMainPhase();
    declareAttackers(archers, mammoth);
    passPriorityRound();
    new PlayerActions.DeclareBlocker(blocker).perform(opponent, [mammoth]);
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    expect(game.stack.spellCast(caster, inHand("Fog"))).toBe(true);
    passPriorityRound();

    passPriorityRound();
    expect(game.currentStepIndex).toBe(StepIndex.FirstStrikeDamage);
    expect(opponent.life).toBe(20);
    passPriorityRound();
    expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
    game.pendingCombatDamageChoice.submit(caster, [2, 1]);
    expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toHaveLength(0);
    expect([blocker.damageTaken, mammoth.damageTaken, opponent.life]).toEqual([0, 0, 20]);

    expect(game.stack.spellCast(caster, inHand("Lightning Bolt"), [opponent])).toBe(true);
    passPriorityRound();
    expect(opponent.life).toBe(17);
    gameEventManager.addEvent(new GameEvent_Cleanup(caster));
    gameEventManager.addEvent(new GameEvent_DealDamage(mammoth, opponent, 3, DamageKind.Combat));
    expect(opponent.life).toBe(14);
});

test.each(["Cockatrice", "Thicket Basilisk"])("%s destroys the attacker it blocked even after dying in combat", name => {
    const source = permanent(name, opponent);
    const attacker = permanent("Craw Wurm");
    startMainPhase();
    declareAttackers(attacker);
    passPriorityRound();
    new PlayerActions.DeclareBlocker(source).perform(opponent, [attacker]);
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    expect(opponent.graveyard.objects.map(card => card.card)).toContain(source.card);
    expect(caster.battlefield.objects).toContain(attacker);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(caster.graveyard.objects.map(card => card.card)).toContain(attacker.card);
});

test.each(["Cockatrice", "Thicket Basilisk"])("%s ignores Walls and remembers the original non-Wall blocker", name => {
    const source = permanent(name);
    const wall = permanent("Wall of Air", opponent);
    const spider = permanent("Giant Spider", opponent);
    startMainPhase();
    declareAttackers(source);
    passPriorityRound();
    for (const blocker of [wall, spider])
        new PlayerActions.DeclareBlocker(blocker).perform(opponent, [source]);
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    const returned = moveTestCard(moveTestCard(spider, opponent.hand), opponent.battlefield);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(opponent.battlefield.objects).toEqual(expect.arrayContaining([wall, returned]));
});

test("Lure requires every able blocker and respects flying, reach, and tapped creatures", () => {
    const flyer = permanent("Cockatrice");
    const bear = permanent("Grizzly Bears", opponent);
    const spider = permanent("Giant Spider", opponent);
    const birds = permanent("Birds of Paradise", opponent);
    const tapped = permanent("Air Elemental", opponent);
    startMainPhase();
    tapped.tapped = true;
    enchant("Lure", flyer);
    declareAttackers(flyer);
    passPriorityRound();
    expect(CombatManager.canBlockAttacker(bear, flyer)).toBe(false);
    expect(CombatManager.canConfirmBlocks()).toBe(false);
    new PlayerActions.DeclareBlocker(spider).perform(opponent, [flyer]);
    expect(CombatManager.canConfirmBlocks()).toBe(false);
    new PlayerActions.DeclareBlocker(birds).perform(opponent, [flyer]);
    expect(CombatManager.canConfirmBlocks()).toBe(true);
});

test("overlapping Lures require the block that satisfies the most abilities", () => {
    const first = permanent("Grizzly Bears");
    const second = permanent("Grizzly Bears");
    const blocker = permanent("Giant Spider", opponent);
    startMainPhase();
    enchant("Lure", first);
    enchant("Lure", second);
    const secondLure = enchant("Lure", first);
    declareAttackers(first, second);
    passPriorityRound();
    new PlayerActions.DeclareBlocker(blocker).perform(opponent, [second]);
    expect(CombatManager.canConfirmBlocks()).toBe(false);
    new PlayerActions.DeclareBlocker(blocker).perform(opponent, [first]);
    expect(CombatManager.canConfirmBlocks()).toBe(true);
    moveTestCard(secondLure, caster.graveyard);
    new PlayerActions.DeclareBlocker(blocker).perform(opponent, [second]);
    expect(CombatManager.canConfirmBlocks()).toBe(true);
});

test("Camouflage replaces the declaration once, randomizes completed piles, and checks each block", () => {
    const flyer = permanent("Birds of Paradise");
    const ground = permanent("Grizzly Bears");
    const bear = permanent("Grizzly Bears", opponent);
    const elves = permanent("Llanowar Elves", opponent);
    const spider = permanent("Giant Spider", opponent);
    const giant = permanent("Two-Headed Giant of Foriys", opponent);
    startMainPhase();
    declareAttackers(flyer, ground);
    for (let i = 0; i < 2; i++) {
        expect(game.stack.spellCast(caster, inHand("Camouflage"))).toBe(true);
        passPriorityRound();
    }
    expect(game.pendingResolutionChoice).toBeNull();
    passPriorityRound();
    expect(game.declarationPlayer).toBeNull();
    expect(game.priorityPlayer).toBeNull();
    const order = game.pendingReplacementChoice;
    if (order?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected replacement order");
    order.submit(opponent, 1);
    const first = game.pendingResolutionChoice;
    expect(first.player).toBe(opponent);
    first.submit(caster, [bear]);
    expect(game.pendingResolutionChoice).toBe(first);
    first.submit(opponent, [bear, giant]);
    const second = game.pendingResolutionChoice;
    expect(second.options).not.toContain(bear);
    expect(second.options).toContain(giant);
    expect([...CombatManager.blockRelationships()]).toEqual([]);
    // A zero draw swaps the two attackers. Only the spider can block the flyer.
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
        second.submit(opponent, [spider, giant, elves]);
        expect(random).toHaveBeenCalled();
    } finally { random.mockRestore(); }
    expect(game.pendingResolutionChoice).toBeNull();
    expect(game.priorityPlayer).toBe(caster);
    expect([...CombatManager.blockRelationships()]).toEqual([[bear, ground], [giant, ground], [spider, flyer]]);
});

test("Camouflage can leave an attacker with Lure unblocked and expires at cleanup", () => {
    const bear = permanent("Grizzly Bears");
    const spider = permanent("Giant Spider", opponent);
    const forest = permanent("Forest");
    startMainPhase();
    stockLibrary(opponent);
    enchant("Lure", bear);
    const spell = inHand("Camouflage");
    expect(spell.canPlay()).toBe(false);
    declareAttackers(bear);
    expect(spell.canPlay()).toBe(true);
    new PlayerActions.PlayCard(spell).perform(caster);
    expect(forest.tapped).toBe(true);
    passPriorityRound();
    passPriorityRound();
    game.pendingResolutionChoice.submit(opponent, []);
    expect(CombatManager.isUnblocked(bear)).toBe(true);
    expect(game.declarationPlayer).toBeNull();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    expect(opponent.life).toBe(18);
    new PlayerActions.DeclareAttacker(spider).perform(opponent, [caster]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    expect(game.pendingResolutionChoice).toBeNull();
    expect(game.declarationPlayer).toBe(caster);
});

test("Camouflage can't be cast by the defending player during the attacker's turn", () => {
    const attacker = permanent("Grizzly Bears");
    startMainPhase();
    declareAttackers(attacker);
    gameEventManager.addEvent(new GameEvent_Advance(caster));
    expect(game.priorityPlayer).toBe(opponent);
    expect(inHand("Camouflage", opponent).canPlay()).toBe(false);
});

test("Camouflage allows a giant to block two Basilisks and fires both blocking triggers", () => {
    const attackers = [permanent("Thicket Basilisk"), permanent("Thicket Basilisk")];
    const giant = permanent("Two-Headed Giant of Foriys", opponent);
    startMainPhase();
    declareAttackers(...attackers);
    expect(game.stack.spellCast(caster, inHand("Camouflage"))).toBe(true);
    passPriorityRound();
    passPriorityRound();
    game.pendingResolutionChoice.submit(opponent, [giant]);
    game.pendingResolutionChoice.submit(opponent, [giant]);
    expect(CombatManager.blockingCreatures.get(giant)).toEqual(new Set(attackers));
    chooseTriggerOrder();
    expect(game.stack.objects).toHaveLength(2);
    for (const basilisk of attackers) moveTestCard(basilisk, caster.hand);
    passPriorityRound();
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    chooseTriggerOrder();
    expect(game.stack.objects).toHaveLength(2);
    passPriorityRound();
    expect(opponent.graveyard.objects.map(object => object.card)).toContain(giant.card);
    passPriorityRound();
    expect(game.stack.objects).toHaveLength(0);
});

describe("Channel", () => {
    function resolveChannel() {
        expect(game.stack.spellCast(caster, inHand("Channel"))).toBe(true);
        passPriorityRound();
    }

    function pick(player: Player, label: string) {
        const choice = game.pendingOptionChoice;
        const index = choice.options.indexOf(label);
        expect(index).toBeGreaterThanOrEqual(0);
        choice.submit(player, index);
    }

    test("only its caster can pay life repeatedly for immediate colorless mana until cleanup", () => {
        startMainPhase();
        resolveChannel();
        const [action] = game.getSpecialActions(caster);
        game.takeSpecialAction(opponent, action);
        game.takeSpecialAction(caster, action);
        game.takeSpecialAction(caster, action);
        expect(caster.life).toBe(18);
        expect(caster.manaPool[ManaColour.Colourless]).toBe(2);
        expect(game.stack.objects).toHaveLength(0);
        expect(gameEventManager.records.thisTurn(GameRecordType.AbilityActivated)).toHaveLength(0);
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_Cleanup(caster));
        game.takeSpecialAction(caster, action);
        expect(game.getSpecialActions(caster)).toEqual([]);
        expect(caster.life).toBe(18);
    });

    test("two copies share the same life total when paying for X and cancelling spends nothing", () => {
        startMainPhase();
        resolveChannel();
        resolveChannel();
        caster.life = 5;
        const quake = inHand("Earthquake");
        expect(playerActionManager.getCardActions(quake, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.R] = 1;
        const [cast] = playerActionManager.getCardActions(quake, caster);
        const [channel] = game.getSpecialActions(caster);
        cast.perform(caster);
        expect(game.pendingXChoice.max).toBe(5);
        game.pendingXChoice.submit(caster, 2);
        pick(caster, channel.label);
        pick(caster, "Cancel payment");
        expect(quake.zone).toBe(caster.hand);
        expect(caster.life).toBe(5);
        cast.perform(caster);
        game.pendingXChoice.submit(caster, 2);
        pick(caster, channel.label);
        pick(caster, channel.label);
        pick(caster, "Continue to payment");
        expect(caster.life).toBe(3);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([1, 18]);
    });

    test("combines an explicitly chosen life payment with autotapped lands", () => {
        startMainPhase();
        resolveChannel();
        const [action] = game.getSpecialActions(caster);
        const forest = permanent("Forest");
        const bears = inHand("Grizzly Bears");
        new PlayerActions.PlayCard(bears).perform(caster);
        pick(caster, action.label);
        pick(caster, "Continue to payment");
        expect(caster.life).toBe(19);
        expect(forest.tapped).toBe(true);
        expect(game.stack.objects.at(-1)).toMatchObject({ card: bears.card });
    });

    test("can spend the caster's last life before state-based actions are checked", () => {
        startMainPhase();
        resolveChannel();
        caster.life = 1;
        const [action] = game.getSpecialActions(caster);
        game.takeSpecialAction(caster, action);
        expect(caster.life).toBe(0);
        expect(caster.manaPool[ManaColour.Colourless]).toBe(1);
        expect(game.isOver).toBe(true);
        expect(game.getManaPaymentActions(caster)).toEqual([]);
    });

    test("pays for an activated ability and for a spell's payment during resolution", () => {
        startMainPhase();
        resolveChannel();
        const [channel] = game.getSpecialActions(caster);
        const prism = permanent("Celestial Prism");
        activate(prism);
        pick(caster, channel.label);
        pick(caster, channel.label);
        pick(caster, "Continue to payment");
        game.pendingColourChoice.submit(caster, "G");
        expect(caster.life).toBe(18);
        expect(prism.tapped).toBe(true);

        const bears = inHand("Grizzly Bears");
        expect(game.stack.spellCast(caster, bears)).toBe(true);
        const spell = game.stack.objects.at(-1);
        expect(game.stack.spellCast(opponent, inHand("Power Sink", opponent), [spell], 2)).toBe(true);
        passPriorityRound();
        expect(game.priorityPlayer).toBeNull();
        pick(caster, channel.label);
        pick(caster, "Pay {G}{C}");
        expect(game.stack.objects).toEqual([spell]);
        expect(caster.life).toBe(17);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
    });
});

describe("Fastbond", () => {
    function playLand(name: string, player = caster) {
        const land = inHand(name, player);
        new PlayerActions.PlayCard(land).perform(player);
        expect(player.battlefield.objects.some(permanent => permanent.card === land.card)).toBe(true);
    }

    test("counts lands played before it entered and keeps its damage trigger when it leaves", () => {
        startMainPhase();
        playLand("Forest");
        permanent("Fastbond");
        const bond = permanent("Fastbond");
        permanent("Mountain");
        expect(game.stack.objects).toHaveLength(0);
        playLand("Forest");
        chooseTriggerOrder();
        expect(game.stack.objects).toHaveLength(2);
        expect(caster.life).toBe(20);
        moveTestCard(bond, caster.graveyard);
        passPriorityRound();
        passPriorityRound();
        expect(caster.life).toBe(18);
        playLand("Mountain");
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.life).toBe(17);
        expect(gameEventManager.records.thisTurn(GameRecordType.LandPlayed)).toHaveLength(3);
    });

    test("the first land is free each turn and extra plays require a live permission and legal timing", () => {
        startMainPhase();
        const bond = permanent("Fastbond");
        playLand("Forest");
        expect(game.stack.objects).toHaveLength(0);
        const land = inHand("Island");
        const bolt = inHand("Lightning Bolt");
        expect(game.stack.spellCast(caster, bolt, [opponent])).toBe(true);
        expect(land.canPlay()).toBe(false);
        passPriorityRound();
        expect(land.canPlay()).toBe(true);
        moveTestCard(bond, caster.graveyard);
        expect(land.canPlay()).toBe(false);
        permanent("Fastbond");
        stockLibrary(opponent);
        stockLibrary(caster);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(land.canPlay()).toBe(false);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
        playLand("Forest", opponent);
        expect(inHand("Forest", opponent).canPlay()).toBe(false);
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
        playLand("Forest");
        expect(game.stack.objects).toHaveLength(0);
    });
});
