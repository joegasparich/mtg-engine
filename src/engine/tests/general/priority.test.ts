import { makeAbility } from "@engine/abilities";
import { AbilityPart_Activate_Mana } from "@engine/abilities/parts/activate/AbilityPart_Activate_Mana";
import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { GameEvent_Advance,GameEvent_CastSpell,GameEvent_Cleanup,GameEvent_GoToNextStep } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { AutoPassMode } from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,BASIC_DECK,ANCESTRAL_RECALL,FOREST,GRIZZLY_BEARS,passPriorityRound,startMainPhase,startTestGame,stockLibrary } from "@engine/tests/testData";
import { cardData } from "~/index";

beforeEach(() => Game.init());

test("passes priority in turn order and resolves one object at a time in stack order", () => {
    const player = game.addPlayer(BASIC_DECK);
    const opponent = game.addPlayer([]);
    const third = game.addPlayer([]);
    startMainPhase();
    game.infiniteMana = true;
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const secondBears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const forest = addTestCard(cardData[FOREST], player, player.hand);
    const opponentBears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.hand);
    const recall = addTestCard(cardData[ANCESTRAL_RECALL], opponent, opponent.hand);
    const drawn = stockLibrary(third, 3);

    gameEventManager.addEvent(new GameEvent_CastSpell(opponent, recall, [third]));
    expect(recall.zone).toBe(opponent.hand);
    new PlayerActions.PlayCard(bears).perform(player);
    expect(game.priorityPlayer).toBe(player);
    expect(playerActionManager.getCardActions(secondBears, player)).toEqual([]);
    expect(playerActionManager.getCardActions(forest, player)).toEqual([]);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    expect(game.currentStepIndex).toBe(StepIndex.Main);
    expect(game.stack.objects).toMatchObject([{ card: bears.card }]);

    gameEventManager.addEvent(new GameEvent_Advance(third));
    expect(game.priorityPlayer).toBe(player);
    gameEventManager.addEvent(new GameEvent_Advance(player));
    expect(game.priorityPlayer).toBe(opponent);
    expect(playerActionManager.getCardActions(opponentBears, opponent)).toEqual([]);
    new PlayerActions.PlayCard(recall).perform(opponent);
    game.pendingTargeter.onTargeted([third]);
    expect(game.priorityPlayer).toBe(opponent);
    expect(game.stack.objects).toMatchObject([{ card: bears.card }, { card: recall.card }]);

    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    expect(game.priorityPlayer).toBe(third);
    gameEventManager.addEvent(new GameEvent_Advance(third));
    expect(game.priorityPlayer).toBe(player);
    expect(third.hand.objects).toHaveLength(0);
    gameEventManager.addEvent(new GameEvent_Advance(player));
    expect(third.hand.objects.map(object => object.card)).toEqual(drawn.reverse().map(card => card.card));
    expect(game.priorityPlayer).toBe(player);
    expect(game.stack.objects).toMatchObject([{ card: bears.card }]);
    expect(player.battlefield.objects).toHaveLength(0);
    passPriorityRound();
    expect(player.battlefield.objects.map(object => object.card)).toEqual([bears.card]);
    expect(game.stack.objects).toHaveLength(0);
    expect(game.priorityPlayer).toBe(player);
});

test.each(Object.values(AutoPassMode))("a player can change auto-pass to %s while holding priority with a draw spell", mode => {
    game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const island = addTestCard(cardData.find(card => card.name === "Island"), opponent, opponent.battlefield);
    const recall = addTestCard(cardData[ANCESTRAL_RECALL], opponent, opponent.hand);
    startTestGame({ allowAutoSkip: true });
    stockLibrary(opponent, 3);
    expect(game.currentStepIndex).toBe(StepIndex.Upkeep);
    expect(game.priorityPlayer).toBe(opponent);

    opponent.autoPassMode = mode;
    if (mode !== AutoPassMode.None) {
        game.checkState();
        expect(recall.zone).toBe(opponent.hand);
        expect(island.tapped).toBe(false);
    } else {
        new PlayerActions.PlayCard(recall).perform(opponent);
        gameEventManager.addEvent(new GameEvent_Advance());
        expect(game.pendingTargeter?.source).toBe(recall);
        game.pendingTargeter.onTargeted([opponent]);
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([recall.card]);
        expect(island.tapped).toBe(true);
    }

    expect(game.currentStepIndex).toBe(StepIndex.Main);
    gameEventManager.addEvent(new GameEvent_Advance());
    expect(game.currentStepIndex).toBe(StepIndex.SecondMain);
    gameEventManager.addEvent(new GameEvent_Advance());
    expect(game.currentStepIndex).toBe(StepIndex.End);
    expect(game.canEndTurn).toBe(true);
    expect(game.turnNumber).toBe(0);
});

test("ending the turn gives the opponent a final chance to respond", () => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    startTestGame({ allowAutoSkip: true });
    gameEventManager.addEvent(new GameEvent_Advance(player));
    gameEventManager.addEvent(new GameEvent_Advance(player));
    expect(game.canEndTurn).toBe(true);
    stockLibrary(opponent, 4);
    const recall = addTestCard(cardData[ANCESTRAL_RECALL], opponent, opponent.hand);
    addTestCard(cardData.find(card => card.name === "Island"), opponent, opponent.battlefield);

    gameEventManager.addEvent(new GameEvent_Advance(player));
    expect(game.currentStepIndex).toBe(StepIndex.End);
    expect(game.priorityPlayer).toBe(opponent);
    expect(game.canEndTurn).toBe(false);
    new PlayerActions.PlayCard(recall).perform(opponent);
    game.pendingTargeter.onTargeted([opponent]);
    expect(opponent.graveyard.objects.map(object => object.card)).toEqual([recall.card]);
    expect(game.turnNumber).toBe(0);
    expect(game.canEndTurn).toBe(true);

    gameEventManager.addEvent(new GameEvent_Advance(player));
    expect(game.turnNumber).toBe(1);
    expect(game.currentTurnPlayer()).toBe(opponent);
});

test("auto-skip offers an affordable special action to its authorized player at priority", () => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const source = addTestCard(cardData[FOREST], player, player.battlefield);
    const forest = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
    startTestGame({ allowAutoSkip: true });
    expect(game.currentStepIndex).toBe(StepIndex.Main);
    const ability = makeAbility({ parts: {
        AbilityPart_Activate_Mana: { cost: "{1}" },
        AbilityPart_Effect_GainLife: { amount: 1, target: "CONTROLLER" },
    } }, source);
    const action = { player: opponent, label: "Pay mana to gain 1 life", ability };
    game.registerSpecialActionUntilEndOfTurn(action);
    game.takeSpecialAction(opponent, action);
    expect(opponent.life).toBe(20);

    gameEventManager.addEvent(new GameEvent_Advance(player));
    expect(game.priorityPlayer).toBe(opponent);
    expect(game.getSpecialActions(opponent)).toEqual([action]);
    game.takeSpecialAction(player, action);
    expect(opponent.life).toBe(20);

    const activation = ability.parts.find(part => part instanceof AbilityPart_Activate_Mana);
    activation.cost = "{2}";
    expect(game.getSpecialActions(opponent)).toEqual([]);
    game.takeSpecialAction(opponent, action);
    expect(opponent.life).toBe(20);
    expect(forest.tapped).toBe(false);

    activation.cost = "{1}";
    game.takeSpecialAction(opponent, action);
    expect(opponent.life).toBe(21);
    expect(player.life).toBe(20);
    expect(forest.tapped).toBe(true);
    expect(source.tapped).toBe(false);
    expect(game.stack.objects).toEqual([]);
});

test.each(["cleanup", "new game"])("disposes registered special-action ability parts at %s", when => {
    const player = game.addPlayer([]);
    startMainPhase();
    const origin = addTestCard(cardData[FOREST], player, player.battlefield);
    const ability = makeAbility({ parts: { AbilityPart_Activate_Mana: { cost: "{0}" } } }, origin);
    const [part] = ability.parts;
    const setup = vi.spyOn(part, "setup");
    const cleanup = vi.spyOn(part, "cleanup");
    game.registerSpecialActionUntilEndOfTurn({ player, label: "Special action", ability });
    expect(setup).toHaveBeenCalledExactlyOnceWith(ability);

    if (when === "cleanup")
        gameEventManager.addEvent(new GameEvent_Cleanup(player));
    else
        Game.init();

    expect(cleanup).toHaveBeenCalledExactlyOnceWith(ability);
    expect(game.getSpecialActions(player)).toEqual([]);
});

test.each(["Giant Growth", "Frozen Shade"])("Smart holds for %s only during combat", name => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    opponent.autoPassMode = AutoPassMode.Smart;
    game.infiniteMana = true;
    addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    addTestCard(cardData.find(card => card.name === name), opponent,
        name === "Frozen Shade" ? opponent.battlefield : opponent.hand);
    startTestGame({ allowAutoSkip: true });
    expect(game.currentStepIndex).toBe(StepIndex.Main);
    expect(game.priorityPlayer).toBe(player);

    gameEventManager.addEvent(new GameEvent_Advance(player));
    expect(game.currentStepIndex).toBe(StepIndex.BeginningOfCombat);
    expect(game.priorityPlayer).toBe(opponent);
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    expect(game.declarationPlayer).toBe(player);
});

test("Smart waits for an affordable counterspell only when there is a legal target", () => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    opponent.autoPassMode = AutoPassMode.Smart;
    addTestCard(cardData.find(card => card.name === "Counterspell"), opponent, opponent.hand);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    game.infiniteMana = true;
    startTestGame({ allowAutoSkip: true });
    expect(game.currentStepIndex).toBe(StepIndex.Main);
    new PlayerActions.PlayCard(bears).perform(player);
    expect(game.priorityPlayer).toBe(opponent);
    expect(game.stack.objects).toHaveLength(1);
    game.infiniteMana = false;
    game.checkState();
    expect(game.stack.objects).toHaveLength(0);
    expect(game.priorityPlayer).toBe(player);
});

test.each([
    ["Blue Elemental Blast", "Gray Ogre"],
    ["Red Elemental Blast", "Air Elemental"],
])("Smart holds for %s when its counter mode can target the spell on the stack", (blastName, matchingName) => {
    const caster = game.addPlayer([]);
    const responder = game.addPlayer([]);
    responder.autoPassMode = AutoPassMode.Smart;
    game.infiniteMana = true;
    const blast = addTestCard(cardData.find(card => card.name === blastName), responder, responder.hand);
    const matching = cardData.find(card => card.name === matchingName);
    addTestCard(matching, responder, responder.battlefield);
    const legalSpell = addTestCard(matching, caster, caster.hand);
    const wrongColour = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.hand);
    startTestGame({ allowAutoSkip: true });

    new PlayerActions.PlayCard(wrongColour).perform(caster);
    expect(caster.battlefield.objects.some(permanent => permanent.card === wrongColour.card)).toBe(true);
    new PlayerActions.PlayCard(legalSpell).perform(caster);
    expect(game.priorityPlayer).toBe(responder);
    expect(game.stack.objects).toMatchObject([{ card: legalSpell.card }]);
    expect(blast.canChooseSpellMode(0)).toBe(true);
    expect(playerActionManager.getCardActions(blast, responder)).toHaveLength(1);
});

test.each([AutoPassMode.Smart, AutoPassMode.All])("the other player keeps their own priority stops with %s selected", mode => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    player.autoPassMode = mode;
    game.infiniteMana = true;
    addTestCard(cardData.find(card => card.name === "Lightning Bolt"), player, player.hand);
    addTestCard(cardData[ANCESTRAL_RECALL], opponent, opponent.hand);
    startTestGame({ allowAutoSkip: true });
    if (mode === AutoPassMode.Smart) {
        expect(game.priorityPlayer).toBe(player);
        expect(game.currentStepIndex).toBe(StepIndex.Upkeep);
        gameEventManager.addEvent(new GameEvent_Advance(player));
    }
    expect(game.priorityPlayer).toBe(opponent);
    expect(game.currentStepIndex).toBe(StepIndex.Upkeep);
});

test.each([
    ["Terror", "Grizzly Bears", "Black Knight", "Gray Ogre"],
    ["Blue Elemental Blast", "Gray Ogre", "Grizzly Bears", "Gray Ogre"],
    ["Royal Assassin", "Grizzly Bears", "Grizzly Bears", "Gray Ogre"],
])("Smart skips %s when its only legal target is a friendly creature", (removal, own, illegal, legal) => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const activated = removal === "Royal Assassin";
    const source = addTestCard(cardData.find(card => card.name === removal), player,
        activated ? player.battlefield : player.hand);
    const friendly = addTestCard(cardData.find(card => card.name === own), player, player.battlefield);
    startMainPhase();
    game.infiniteMana = true;
    player.autoPassMode = AutoPassMode.Smart;
    if (activated) friendly.tapped = true;
    addTestCard(cardData.find(card => card.name === illegal), opponent, opponent.battlefield);
    expect(playerActionManager.getCardActions(source, player)).toHaveLength(1);
    expect(playerActionManager.shouldAutoPassPriority(player)).toBe(true);
    const enemy = addTestCard(cardData.find(card => card.name === legal), opponent, opponent.battlefield);
    if (activated) enemy.tapped = true;
    expect(playerActionManager.shouldAutoPassPriority(player)).toBe(false);
});
