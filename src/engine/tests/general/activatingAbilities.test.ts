import { EffectDuration } from "@engine/abilities/EffectDuration";
import { TurnRestriction } from "@engine/abilities/StepTiming";
import { PlayerActions } from "@engine/actions";
import playerActionManager,{ TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { GameEvent_ActivateAbility,GameEvent_GoToStep,GameEvent_TapCard,GameRecordType,ResolutionChoiceKind } from "@engine/events";
import { GameEvent_CheckManaCost,ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import gameEventManager,{ type EventCheck,type GameEvent,GameEventType } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { ManaColour } from "@engine/mana";
import Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { chooseTriggerOrder, addTestCard,FOREST,GRIZZLY_BEARS,MOUNTAIN,moveTestCard,passPriorityRound,startMainPhase,startTestGame } from "@engine/tests/testData";
import { AbilityActivator,type AbilityDef,CardType } from "~/defs";
import { cardData } from "~/index";

let player: Player;

beforeEach(async () => {
    Game.init();
    game.players.length = 0;
    player = game.addPlayer([]);
});

test("a mana ability taps its land and resolves without touching the stack", () => {
    startTestGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    game.stack.spellCast(player, bears);

    const abilityEnteredStack = vi.spyOn(game.stack, "abilityActivated");
    const performed: GameEvent[] = [];
    const observe = (event: GameEvent) => performed.push(event);

    gameEventManager.onPerformed(GameEventType.All, observe);
    try {
        new PlayerActions.ActivateAbility(forest, forest.abilities[0]).perform(player);
    } finally {
        gameEventManager.offPerformed(GameEventType.All, observe);
    }

    expect(performed.map(event => event.type)).toEqual([GameEventType.TapCard, GameEventType.AddMana, GameEventType.ActivateAbility]);
    expect(performed[0].effect).toBeUndefined();
    expect(performed[1].effect?.ability).toBe(forest.abilities[0]);

    expect(abilityEnteredStack).not.toHaveBeenCalled();
    expect(game.stack.objects).toHaveLength(1);
    expect(game.stack.objects).toContainEqual(expect.objectContaining({ card: bears.card }));
    expect(gameEventManager.records.thisTurn(GameRecordType.AbilityActivated)[0].stackAbility).toBeUndefined();
    expect(forest.tapped).toBe(true);
    expect(player.manaPool[ManaColour.G]).toBe(1);
});

test("an activation can pay life only when the player can afford the entire cost", () => {
    startMainPhase();
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_Activate_PayLife: { amount: 2 },
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    player.life = 3;
    gameEventManager.addEvents([
        new GameEvent_ActivateAbility(player, source, ability),
        new GameEvent_ActivateAbility(player, source, ability),
    ]);
    expect(player.life).toBe(1);
    expect(game.stack.objects).toHaveLength(1);
    expect(gameEventManager.records.thisTurn(GameRecordType.AbilityActivated)[0].stackAbility).toBe(game.stack.objects[0]);
    expect(ability.canActivate()).toBe(false);
    player.life = 2;
    expect(ability.canActivate()).toBe(true);
});

test("two queued activations cannot pay with the same tap", () => {
    startMainPhase();
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    const ability = forest.abilities[0];
    gameEventManager.addEvents([
        new GameEvent_ActivateAbility(player, forest, ability),
        new GameEvent_ActivateAbility(player, forest, ability),
    ]);

    expect(forest.tapped).toBe(true);
    expect(player.manaPool[ManaColour.G]).toBe(1);
    const activations = gameEventManager.records.thisTurn(GameRecordType.AbilityActivated);
    expect(activations).toHaveLength(1);
    expect(activations[0].ability).toBe(ability);
    expect(activations[0].player).toBe(player);
});

test("a once-per-turn restriction belongs to the ability through control changes and resets on reentry", () => {
    const opponent = game.addPlayer([]);
    startMainPhase();
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [
        { parts: { AbilityPart_Activate_LimitEachTurn: {} } },
        { parts: { AbilityPart_Activate_LimitEachTurn: {} } },
    ] }, player, player.battlefield);
    const [first, second] = source.abilities;
    gameEventManager.addEvents([
        new GameEvent_ActivateAbility(player, source, first),
        new GameEvent_ActivateAbility(player, source, first),
    ]);
    expect(game.stack.objects).toHaveLength(1);
    source.controller = opponent;
    expect(first.canActivate()).toBe(false);
    expect(second.canActivate()).toBe(true);
    const returned = moveTestCard(moveTestCard(source, player.hand), player.battlefield);
    expect(returned.abilities[0].canActivate()).toBe(true);
});

test("a filtering mana ability can pay its activation cost from the pool and a land", () => {
    startMainPhase();
    const filter = addTestCard({
        ...cardData[GRIZZLY_BEARS], name: "Test mana filter", types: [CardType.Artifact],
        abilities: [{ isManaAbility: true, parts: {
            AbilityPart_Activate_Mana: { cost: "{2}" },
            AbilityPart_Activate_Tap: {},
            AbilityPart_Effect_AddMana: { target: "THIS.controller", mana: "{R}" },
        } }],
    }, player, player.battlefield);
    const land = addTestCard(cardData[FOREST], player, player.battlefield);
    expect(playerActionManager.getCardActions(filter, player)).toHaveLength(0);
    player.manaPool[ManaColour.U] = 1;
    playerActionManager.getCardActions(filter, player)[0].perform(player);
    expect(land.tapped).toBe(true);
    expect(filter.tapped).toBe(true);
    expect(player.manaPool).toEqual([0, 0, 0, 1, 0, 0]);
    expect(game.stack.objects).toHaveLength(0);
});

test("two queued activations cannot pay with the same mana", () => {
    startMainPhase();
    const creature = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ parts: { AbilityPart_Activate_Mana: { cost: "{1}{G}" } } }],
    }, player, player.battlefield);
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    player.manaPool[ManaColour.U] = 1;

    expect(playerActionManager.getCardActions(creature, player)).toHaveLength(1);
    const [ability] = creature.abilities;
    gameEventManager.addEvents([
        new GameEvent_ActivateAbility(player, creature, ability),
        new GameEvent_ActivateAbility(player, creature, ability),
    ]);

    expect(forest.tapped).toBe(true);
    expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
    expect(game.stack.objects).toHaveLength(1);
    expect(playerActionManager.getCardActions(creature, player)).toHaveLength(0);
});

test("an owner-only activation uses its owner's mana after a control change", () => {
    const opponent = game.addPlayer([]);
    startMainPhase();
    const creature = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{
            activator: AbilityActivator.Owner,
            parts: { AbilityPart_Activate_Mana: { cost: "{G}" } },
        }],
    }, player, player.battlefield);
    creature.controller = opponent;
    opponent.manaPool[ManaColour.G] = 1;
    expect(playerActionManager.getCardActions(creature, player)).toHaveLength(0);

    player.manaPool[ManaColour.G] = 1;
    const [activate] = playerActionManager.getCardActions(creature, player);
    activate.perform(player);
    expect(player.manaPool[ManaColour.G]).toBe(0);
    expect(opponent.manaPool[ManaColour.G]).toBe(1);
    expect(game.stack.objects[0]).toMatchObject({ controller: player, source: creature });
});

test("an activation with mana and tap costs reserves its source and only spends mana if it taps", () => {
    startMainPhase();
    const source = addTestCard({
        ...cardData[FOREST],
        abilities: [{ parts: {
            AbilityPart_Activate_Mana: { cost: "{G}" },
            AbilityPart_Activate_Tap: {},
        } }],
    }, player, player.battlefield);
    const [ability] = source.abilities;
    const activate = () => gameEventManager.addEvent(new GameEvent_ActivateAbility(player, source, ability));

    activate();
    expect(source.tapped).toBe(false);
    expect(player.manaPool[ManaColour.G]).toBe(0);
    expect(game.stack.objects).toHaveLength(0);

    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    const blockTapAfterManaIsProduced = (check: EventCheck) => {
        if (forest.tapped)
            check.removeWhere(event => event instanceof GameEvent_TapCard && event.permanent === source);
    };
    gameEventManager.onCheck(blockTapAfterManaIsProduced);
    try {
        activate();
        expect(forest.tapped).toBe(true);
        expect(source.tapped).toBe(false);
        expect(player.manaPool[ManaColour.G]).toBe(1);
        expect(game.stack.objects).toHaveLength(0);
    } finally {
        gameEventManager.offCheck(blockTapAfterManaIsProduced);
    }

    activate();
    expect(source.tapped).toBe(true);
    expect(player.manaPool[ManaColour.G]).toBe(0);
    expect(game.stack.objects).toHaveLength(1);
});

test("targeted activations require a choice and each stack occurrence keeps its own target", () => {
    const opponent = game.addPlayer([]);
    startMainPhase();
    const source = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ parts: {
            AbilityPart_Activate_Mana: { cost: "{R}" },
            AbilityPart_Target: { targets: [{ saveAs: "RECIPIENT", validTargets: [TargetTypeKeys.Player] }] },
            AbilityPart_Effect_DealDamage: { source: "THIS", assignments: [{ target: "RECIPIENT", amount: 1 }] },
        } }],
    }, player, player.battlefield);
    player.manaPool[ManaColour.R] = 2;
    const [ability] = source.abilities;

    gameEventManager.addEvent(new GameEvent_ActivateAbility(player, source, ability));
    expect(player.manaPool[ManaColour.R]).toBe(2);
    expect(game.stack.objects).toHaveLength(0);

    for (const target of [player, opponent]) {
        new PlayerActions.ActivateAbility(source, ability).perform(player);
        game.pendingTargeter.onTargeted([target]);
    }
    expect(player.manaPool[ManaColour.R]).toBe(0);
    expect(game.stack.objects).toHaveLength(2);
    passPriorityRound();
    expect(opponent.life).toBe(19);
    expect(player.life).toBe(20);
    passPriorityRound();
    expect(player.life).toBe(19);
});

test("temporary power and toughness modifiers add to changed base stats and expire at cleanup", () => {
    startMainPhase();
    const creature = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{
            parts: {
                AbilityPart_Activate_Mana: { cost: "{G}" },
                AbilityPart_ModifyPowerToughness: {
                    duration: EffectDuration.UntilEndOfTurn,
                    permanentsFrom: "THIS",
                    power: -1,
                    toughness: "THIS.toughness",
                },
            },
        }],
    }, player, player.battlefield);
    player.manaPool[ManaColour.G] = 1;
    new PlayerActions.ActivateAbility(creature, creature.abilities[0]).perform(player);
    passPriorityRound();
    expect(creature).toMatchObject({ power: 1, toughness: 4 });

    creature.power = 4;
    creature.toughness = 3;
    expect(creature).toMatchObject({ power: 3, toughness: 5 });

    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Cleanup));
    expect(creature).toMatchObject({ power: 4, toughness: 3 });
});

test("sacrificing the source pays an activation cost before its nonmana ability goes on the stack", () => {
    startMainPhase();
    const creature = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ parts: {
            AbilityPart_Activate_Sacrifice: {},
            AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 2 },
        } }],
    }, player, player.battlefield);
    const [activate] = playerActionManager.getCardActions(creature, player);
    activate.perform(player);
    activate.perform(player);
    expect(player.graveyard.objects.map(object => object.card)).toEqual([creature.card]);
    expect(game.stack.objects).toHaveLength(1);
    expect(player.life).toBe(20);
    passPriorityRound();
    expect(player.life).toBe(22);
});

test.each([true, false])("a two-target ability resolves only if a target remains legal (one remains: %s)", oneRemains => {
    const opponent = game.addPlayer([]);
    startMainPhase();
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_Activate_Mana: { cost: "{1}" },
        AbilityPart_Target: { targets: [{ count: 2, saveAs: "TARGETS", validTargets: [TargetTypeKeys.Permanent] }] },
        AbilityPart_Effect_TapPermanents: { permanentsFrom: "TARGETS" },
        AbilityPart_Effect_GainLife: { target: "THIS.controller", amount: 1 },
    } }] }, player, player.battlefield);
    const [first, second] = Array.from({ length: 2 }, () => addTestCard(cardData[FOREST], opponent, opponent.battlefield));
    player.manaPool[ManaColour.G] = 1;
    playerActionManager.getCardActions(source, player)[0].perform(player);
    game.pendingTargeter.onTargeted([first, second]);
    const returned = moveTestCard(moveTestCard(first, opponent.hand), opponent.battlefield);
    if (!oneRemains)
        moveTestCard(second, opponent.hand);
    passPriorityRound();
    expect(returned.tapped).toBe(false);
    expect(second.tapped).toBe(oneRemains);
    expect(player.life).toBe(oneRemains ? 21 : 20);
});

test("a taxed tap-only mana ability must pay its increase and cannot auto-pay other costs", () => {
    startMainPhase();
    const source = addTestCard({
        ...cardData[FOREST], types: [CardType.Enchantment], subtypes: [], colours: ["W"],
        abilities: [{ isManaAbility: true, parts: {
            AbilityPart_Activate_Tap: {},
            AbilityPart_Effect_AddMana: { target: "THIS.controller", mana: "{G}" },
        } }],
    }, player, player.battlefield);
    const increase = ({ events }: EventCheck) => {
        for (const event of events) {
            if (event instanceof GameEvent_CheckManaCost && event.action === ManaCostAction.ActivateAbility
                && event.source === source)
                event.cost[ManaColour.Generic] += 2;
        }
    };
    gameEventManager.onCheck(increase);
    try {
        player.manaPool[ManaColour.R] = 1;
        const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
        expect(playerActionManager.getCardActions(bears, player)).toEqual([]);
        expect(playerActionManager.getCardActions(source, player)).toEqual([]);
        expect(source.tapped).toBe(false);

        const land = addTestCard(cardData[MOUNTAIN], player, player.battlefield);
        expect(playerActionManager.getCardActions(bears, player)).toEqual([]);
        playerActionManager.getCardActions(source, player)[0].perform(player);
        expect(source.tapped).toBe(true);
        expect(land.tapped).toBe(true);
        expect(player.manaPool).toEqual([0, 0, 0, 0, 1, 0]);

        const special = source.createAbility({ parts: { AbilityPart_Activate_Mana: { cost: "{1}" } } });
        const action = { player, label: "Pay one mana", ability: special };
        game.registerSpecialAction(action);
        expect(game.getSpecialActions(player)).toContain(action);
        game.takeSpecialAction(player, action);
        expect(player.manaPool[ManaColour.G]).toBe(0);
        expect(game.stack.objects).toHaveLength(0);
    } finally {
        gameEventManager.offCheck(increase);
    }
});

test("a step-restricted activation uses the activator's opponent and the configured steps", () => {
    const opponent = game.addPlayer([]);
    const source = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ activator: AbilityActivator.Owner, parts: {
            AbilityPart_Activate_DuringSteps: { turn: TurnRestriction.Opponents, steps: ["Upkeep"] },
        } }],
    }, player, player.battlefield);
    startTestGame();
    source.controller = opponent;
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(source.abilities[0].canActivate()).toBe(false);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(source.abilities[0].canActivate()).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Draw));
    expect(source.abilities[0].canActivate()).toBe(false);
});

test("each delayed ability remembers its own activation target without targeting again", () => {
    const opponent = game.addPlayer([]);
    const source = addTestCard({
        ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
            AbilityPart_Activate_Mana: { cost: "{0}" },
            AbilityPart_Target: { targets: [{ validTargets: [TargetTypeKeys.Player], saveAs: "PLAYER" }] },
            AbilityPart_Effect_CreateDelayedAbility: { passValues: ["PLAYER"], delayedAbility: { parts: {
                AbilityPart_Trigger_StepStart: { step: "End" },
                AbilityPart_Effect_GainLife: { target: "PLAYER", amount: 1 },
            } } },
        } }],
    }, player, player.battlefield);
    startMainPhase();
    for (const target of [player, opponent]) {
        gameEventManager.addEvent(new GameEvent_ActivateAbility(player, source, source.abilities[0], [target]));
        passPriorityRound();
    }
    moveTestCard(source, player.graveyard);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.pendingTargeter).toBeNull();
    chooseTriggerOrder();
    expect(game.stack.objects).toHaveLength(2);
    passPriorityRound();
    passPriorityRound();
    expect([player.life, opponent.life]).toEqual([21, 21]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.stack.objects).toHaveLength(0);
});

test.each([false, true])("an activated ability pays every X and retains its announced value (mana ability = %s)", isManaAbility => {
    startMainPhase();
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ isManaAbility, parts: {
        AbilityPart_Activate_Mana: { cost: "{X}{X}" },
        AbilityPart_Effect_AddMana: { target: "CONTROLLER", mana: "{R}", amount: "X" },
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    player.manaPool[ManaColour.Colourless] = 8;
    for (const x of [-1, 2.5, Infinity, Number.MAX_SAFE_INTEGER, 5])
        expect(gameEventManager.performImmediate(new GameEvent_ActivateAbility(player, source, ability, [], { chosenX: x }))).toBe(false);
    expect(player.manaPool[ManaColour.Colourless]).toBe(8);
    for (const x of [3, 1]) {
        new PlayerActions.ActivateAbility(source, ability).perform(player);
        game.pendingXChoice.submit(player, x);
    }
    expect(game.stack.objects).toHaveLength(isManaAbility ? 0 : 2);
    if (!isManaAbility) {
        passPriorityRound();
        expect(player.manaPool[ManaColour.R]).toBe(1);
        passPriorityRound();
    }
    expect(player.manaPool[ManaColour.R]).toBe(4);
    expect(ability.slate.X).toBeUndefined();
});


function sourceWith(ability: AbilityDef) {
    return addTestCard({
        ...cardData[GRIZZLY_BEARS], name: "Test artifact", types: [CardType.Artifact], cost: "{0}", abilities: [ability],
    }, player, player.battlefield);
}

test("modal activation validates the chosen mode and records the original ability", () => {
    startMainPhase();
    const source = sourceWith({
        parts: { AbilityPart_Activate_Mana: { cost: "{1}" } },
        activationModes: [
            { rulesText: "Gain 1 life.", parts: { AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 1 } } },
            { rulesText: "Gain 3 life.", parts: { AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 3 } } },
        ],
    });
    const [ability] = source.abilities;
    player.manaPool[ManaColour.Colourless] = 1;
    for (const mode of [undefined, -1, 0.5, 2]) {
        expect(gameEventManager.performImmediate(new GameEvent_ActivateAbility(player, source, ability, [], { mode }))).toBe(false);
        expect(player.manaPool[ManaColour.Colourless]).toBe(1);
    }
    expect(game.stack.objects).toEqual([]);

    new PlayerActions.ActivateAbility(source, ability).perform(player);
    const choice = game.currentDecision(player);
    expect(choice).toMatchObject({ choiceKind: ResolutionChoiceKind.Mode, options: ["Gain 1 life.", "Gain 3 life."] });
    expect(game.submitDecision(player, choice.id, 1)).toBe(true);
    expect(gameEventManager.records.thisTurn(GameRecordType.AbilityActivated)).toMatchObject([{ ability }]);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    passPriorityRound();
    expect(player.life).toBe(23);
});

test("a minimum X applies both to the choice and to direct activation", () => {
    startMainPhase();
    const source = sourceWith({
        parts: {
            AbilityPart_Activate_Mana: { cost: "{X}", minX: 1 },
            AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: "X" },
        },
    });
    const [ability] = source.abilities;
    expect(source.canActivate(ability, player)).toBe(false);
    player.manaPool[ManaColour.Colourless] = 2;
    expect(gameEventManager.performImmediate(new GameEvent_ActivateAbility(player, source, ability, [], { chosenX: 0 }))).toBe(false);
    expect(player.manaPool[ManaColour.Colourless]).toBe(2);

    new PlayerActions.ActivateAbility(source, ability).perform(player);
    const choice = game.pendingXChoice;
    expect(choice.canChoose(0)).toBe(false);
    expect(game.currentDecision(player)).toMatchObject({ min: 1, max: 2 });
    choice.submit(player, 2);
    passPriorityRound();
    expect(player.life).toBe(22);
});

test("cancelled or illegal sacrifice selections leave the activation unpaid", () => {
    const opponent = game.addPlayer([]);
    startMainPhase();
    const source = sourceWith({
        parts: {
            AbilityPart_Activate_Tap: {},
            AbilityPart_Activate_SacrificePermanent: {
                predicate: { cardType: CardType.Creature }, prompt: "Choose a creature to sacrifice.", saveAs: "SACRIFICED",
            },
        },
    });
    const [ability] = source.abilities;
    const enemy = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
    expect(source.canActivate(ability, player)).toBe(false);
    const creature = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    for (const costCard of [undefined, enemy, source])
        expect(gameEventManager.performImmediate(new GameEvent_ActivateAbility(player, source, ability, [], { costCard }))).toBe(false);

    new PlayerActions.ActivateAbility(source, ability).perform(player);
    game.pendingResolutionChoice.cancel(player);
    expect(source.tapped).toBe(false);
    expect(creature.zone).toBe(player.battlefield);
    expect(game.stack.objects).toEqual([]);
    expect(gameEventManager.records.thisTurn(GameRecordType.AbilityActivated)).toEqual([]);
});
