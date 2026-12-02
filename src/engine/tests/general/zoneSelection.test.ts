import { GameRecordType } from "@engine/events/GameRecord";
import { getBasicLandMana } from "@engine/abilities/BasicLandMana";
import { getObjectsFromSlateInZones,selectObjectsFromZone } from "@engine/abilities/ZoneSelection";
import { PlayerAction_ActivateAbility,TargetType } from "@engine/actions";
import { CardChoiceVisibility } from "@engine/events";
import { GameEvent_CheckTarget } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager,{ type EventCheck } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { type Spell,StackAbility } from "@engine/GameObject";
import { Stack } from "@engine/Stack";
import { addTestCard,BASIC_DECK,FOREST,GRIZZLY_BEARS,moveTestCard,startMainPhase } from "@engine/tests/testData";
import { Battlefield,Hand,ZoneKind } from "@engine/Zone";
import { BasicLandType,CardType } from "~/defs";
import { cardData } from "~/index";

test("selecting lands with mana abilities follows grants even when the ability cannot activate", () => {
    Game.init();
    const player = game.addPlayer([]);
    const land = addTestCard({ ...cardData[FOREST], subtypes: [] }, player, player.battlefield);
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_SelectObjects: {
            continuous: true,
            zone: ZoneKind.Battlefield, predicate: { cardType: CardType.Land }, saveAs: "LANDS",
        },
        AbilityPart_GrantAbility: { continuous: true, permanentsFrom: "LANDS", grant: getBasicLandMana(BasicLandType.Forest) },
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    const select = () => selectObjectsFromZone(ability, {
        zone: ZoneKind.Battlefield, predicate: { cardType: CardType.Land, hasManaAbility: true },
    });
    land.tapped = true;
    expect(select()).toEqual([land]);
    moveTestCard(source, player.graveyard);
    expect(select()).toEqual([]);
});

test("reference selections can read the same object once on a signal or live as the reference changes", () => {
    Game.init();
    const player = game.addPlayer([]);
    const bears = cardData[GRIZZLY_BEARS];
    const reference = { target: "MARKED", predicate: { cardType: CardType.Creature } };
    const source = addTestCard({ ...bears, abilities: [{ parts: {
        AbilityPart_SelectObjects: [
            { ...reference, inSignal: "CAPTURE", saveAs: "SNAPSHOT" },
            { continuous: true, ...reference, saveAs: "LIVE" },
        ],
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    const { slate } = ability;
    expect(slate.LIVE).toEqual([]);
    expect(slate.SNAPSHOT).toBeUndefined();

    slate.MARKED = [source];
    ability.fireSignal("CAPTURE");
    expect(slate.SNAPSHOT).toEqual([source]);
    expect(slate.LIVE).toEqual([source]);
    expect(getObjectsFromSlateInZones(ability, "LIVE", Battlefield)).toEqual([source]);

    slate.MARKED = [addTestCard(cardData[FOREST], player, player.battlefield)];
    expect(slate.SNAPSHOT).toEqual([source]);
    expect(slate.LIVE).toEqual([]);
    expect(getObjectsFromSlateInZones(ability, "SNAPSHOT", Battlefield)).toEqual([source]);
    expect(getObjectsFromSlateInZones(ability, "LIVE", Battlefield)).toEqual([]);
    ability.fireSignal("CAPTURE");
    expect(slate.SNAPSHOT).toEqual([]);
});

test.each([
    { selection: {}, initial: [0, 1, 2], changed: [0, 1, 2], missing: [0, 1, 2] },
    { selection: { target: "PLAYER" }, initial: [1], changed: [0], missing: [] },
    { selection: { opponentsOf: "PLAYER" }, initial: [0, 2], changed: [1, 2], missing: [] },
    { selection: { target: "THIS.controller", opponentsOf: "PLAYER" }, initial: [0], changed: [], missing: [] },
])("signalled and continuous player selectors apply the same filters: $selection", ({ selection, initial, changed, missing }) => {
    Game.init();
    const players = Array.from({ length: 3 }, () => game.addPlayer([]));
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_SelectPlayers: [
            { ...selection, inSignal: "SELECT", saveAs: "SNAPSHOT" },
            { continuous: true, ...selection, saveAs: "LIVE" },
        ],
    } }] }, players[0], players[0].battlefield);
    const [ability] = source.abilities;
    const { slate } = ability;
    slate.PLAYER = [players[1]];
    ability.fireSignal("SELECT");
    expect(slate.SNAPSHOT).toEqual(initial.map(i => players[i]));
    expect(slate.LIVE).toEqual(slate.SNAPSHOT);

    slate.PLAYER = [players[0]];
    expect(slate.LIVE).toEqual(changed.map(i => players[i]));
    expect(slate.SNAPSHOT).toEqual(initial.map(i => players[i]));

    slate.PLAYER = [];
    ability.fireSignal("SELECT");
    expect(slate.SNAPSHOT).toEqual(missing.map(i => players[i]));
    expect(slate.LIVE).toEqual(slate.SNAPSHOT);
    moveTestCard(source, players[0].graveyard);
    expect(slate.LIVE).toBeUndefined();
});

test("a signalled selection stores a snapshot of matching cards in the chosen player's hand", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const matchingCard = addTestCard(creature, opponent, opponent.hand);
    addTestCard(cardData[FOREST], opponent, opponent.hand);
    addTestCard(creature, player, player.hand);
    const source = addTestCard({
        ...creature,
        abilities: [{ parts: {
            AbilityPart_SelectObjects: {
                inSignal: "SELECT",
                saveAs: "CHOSEN",
                zone: ZoneKind.Hand,
                zoneOf: "PLAYER",
                predicate: { cardType: CardType.Creature },
            },
        } }],
    }, player, player.battlefield);
    const [ability] = source.abilities;

    ability.fireSignal("SELECT");
    expect(ability.slate.CHOSEN).toEqual([]);
    ability.slate.PLAYER = [opponent];
    ability.fireSignal("SELECT");
    expect(ability.slate.CHOSEN).toEqual([matchingCard]);
    expect(getObjectsFromSlateInZones(ability, "CHOSEN", Hand)).toEqual([matchingCard]);

    moveTestCard(matchingCard, opponent.graveyard);
    expect(ability.slate.CHOSEN).toEqual([matchingCard]);
    expect(getObjectsFromSlateInZones(ability, "CHOSEN", Hand)).toEqual([]);
    ability.fireSignal("SELECT");
    expect(ability.slate.CHOSEN).toEqual([]);
});

test("damage can use the size of a slate selection and deals nothing for an empty list", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const source = addTestCard({
        ...creature,
        abilities: [{ parts: {
            AbilityPart_Effect_DealDamage: { source: "THIS", assignments: [{ target: "RECIPIENT", amount: { countFrom: "SELECTED" } }] },
        } }],
    }, player, player.battlefield);
    const [ability] = source.abilities;
    ability.slate.RECIPIENT = [opponent];
    ability.slate.SELECTED = [];
    const onDamage = vi.fn();
    const stopListening = gameEventManager.records.on(GameRecordType.DamageDealt, onDamage);
    try {
        ability.fireSignal("default");
        expect(opponent.life).toBe(20);
        expect(onDamage).not.toHaveBeenCalled();

        ability.slate.SELECTED = [
            addTestCard(creature, player, player.hand),
            addTestCard(creature, player, player.hand),
        ];
        ability.fireSignal("default");
        expect(opponent.life).toBe(18);
        expect(onDamage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source, recipient: opponent, amount: 2 }));
    } finally {
        stopListening();
    }
});

test("a live graveyard selection sees cards from every player enter and leave", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const source = addTestCard({
        ...creature,
        abilities: [{ parts: {
            AbilityPart_SelectObjects: {
                continuous: true,
                saveAs: "GRAVEYARD_CARDS",
                zone: ZoneKind.Graveyard,
            },
        } }],
    }, player, player.battlefield);
    const { slate } = source.abilities[0];
    expect(slate.GRAVEYARD_CARDS).toEqual([]);

    const ownCard = addTestCard(creature, player, player.graveyard);
    const opposingCard = addTestCard(cardData[FOREST], opponent, opponent.graveyard);
    expect(slate.GRAVEYARD_CARDS).toEqual([ownCard, opposingCard]);

    moveTestCard(ownCard, player.library);
    expect(slate.GRAVEYARD_CARDS).toEqual([opposingCard]);
});

test("an unscoped graveyard target can return a card from another player's graveyard", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const opposingCard = addTestCard(creature, opponent, opponent.graveyard);
    const source = addTestCard({
        ...cardData.find(card => card.name === "Resurrection"),
        abilities: [{ parts: {
            AbilityPart_Target: { targets: [{ zone: ZoneKind.Graveyard, saveAs: "CHOSEN", predicate: { cardType: CardType.Creature } }] },
            AbilityPart_Effect_ChangeZones: { inSignal: "SPELL_RESOLVE", target: "CHOSEN", destination: ZoneKind.Battlefield },
        } }],
    }, player, player.hand);

    expect(source.spellTargeter.hasLegalTargets()).toBe(true);
    const forbidTarget = (check: EventCheck) => check.removeWhere(event =>
        event instanceof GameEvent_CheckTarget && event.target === opposingCard);
    gameEventManager.onCheck(forbidTarget);
    try {
        expect(source.spellTargeter.hasLegalTargets()).toBe(false);
        expect(game.stack.spellCast(player, source, [opposingCard])).toBe(false);
    } finally {
        gameEventManager.offCheck(forbidTarget);
    }

    expect(game.stack.spellCast(player, source, [opposingCard])).toBe(true);
    game.stack.resolveAll();
    expect(opponent.graveyard.objects).toEqual([]);
    expect(player.battlefield.objects).toEqual([expect.objectContaining({ card: opposingCard.card, controller: player, owner: opponent })]);
});

test("a configured battlefield target scopes the activation request to the chosen player's zone", () => {
    Game.init();
    const player = game.addPlayer(BASIC_DECK);
    const opponent = game.addPlayer(BASIC_DECK);
    startMainPhase();
    const creature = cardData[GRIZZLY_BEARS];
    const source = addTestCard({
        ...creature,
        abilities: [{ parts: {
            AbilityPart_Activate_Mana: { cost: "{0}" },
            AbilityPart_Target: { targets: [{ zone: ZoneKind.Battlefield, zoneOf: "THIS.controller", saveAs: "CHOSEN" }] },
        } }],
    }, player, player.battlefield);
    const opposingPermanent = addTestCard(creature, opponent, opponent.battlefield);
    const cardInGraveyard = addTestCard(creature, player, player.graveyard);

    new PlayerAction_ActivateAbility(source, source.abilities[0]).perform(player);

    const request = game.pendingTargeter;
    expect(request).toMatchObject({ zone: ZoneKind.Battlefield, targetType: TargetType.Permanent });
    expect(request.validateTargets([source])).toBe(true);
    expect(request.validateTargets([opposingPermanent])).toBe(false);
    expect(request.validateTargets([cardInGraveyard])).toBe(false);
});

test("a configured stack target can choose a spell other than itself", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const target = addTestCard(creature, opponent, opponent.hand);
    const source = addTestCard({
        ...creature,
        types: [CardType.Instant],
        abilities: [{ parts: { AbilityPart_Target: { targets: [{ zone: ZoneKind.Stack, saveAs: "CHOSEN" }] } } }],
    }, player, player.hand);

    expect(source.spellTargeter.hasLegalTargets()).toBe(false);
    expect(game.stack.spellCast(opponent, target)).toBe(true);
    const [targetSpell] = game.stack.objects;
    expect(source.spellTargeter.hasLegalTargets()).toBe(true);
    expect(game.stack.spellCast(player, source, [targetSpell])).toBe(true);
    const spell = game.stack.objects.at(-1) as Spell;
    expect(spell.spellTargeter.validateTargets([spell])).toBe(false);
});

test("selection from the shared stack supports spells and stack abilities", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const card = addTestCard(creature, player, player.hand);
    const source = addTestCard({ ...creature, abilities: [{ parts: {} }] }, opponent, opponent.battlefield);
    const [ability] = source.abilities;
    expect(game.stack.spellCast(player, card)).toBe(true);
    const [spell] = game.stack.objects;
    const stackAbility = new StackAbility(opponent, source, ability, "unused");
    game.stack.onEnter(stackAbility);

    ability.slate.SELECTED = [source, spell, opponent, stackAbility, card];
    expect(getObjectsFromSlateInZones(ability, "SELECTED", Stack)).toEqual([spell, stackAbility]);
    expect(getObjectsFromSlateInZones(ability, "SELECTED", Stack, Battlefield)).toEqual([source, spell, stackAbility]);

    expect(selectObjectsFromZone(ability, { zone: ZoneKind.Stack })).toEqual([spell, stackAbility]);
    expect(selectObjectsFromZone(ability, { zone: ZoneKind.Stack, controlledBy: "THIS.controller" })).toEqual([stackAbility]);
    expect(selectObjectsFromZone(ability, {
        zone: ZoneKind.Stack, predicate: { cardType: CardType.Creature },
    })).toEqual([spell]);
    const anyOf = [{ cardType: CardType.Creature }, { cardType: CardType.Artifact }];
    expect(selectObjectsFromZone(ability, { zone: ZoneKind.Stack, predicate: { anyOf } })).toEqual([spell]);
    const predicate = { anyOf, onBattlefield: true };
    expect(selectObjectsFromZone(ability, { zone: ZoneKind.Stack, predicate })).toEqual([]);
    expect(selectObjectsFromZone(ability, { zone: ZoneKind.Battlefield, predicate })).toEqual([source]);
});

test.each([
    { zone: ZoneKind.Graveyard, visibility: CardChoiceVisibility.Public },
    { zone: ZoneKind.Library, visibility: CardChoiceVisibility.Private },
] as const)("a resolving ability can choose a $zone card and pass it to another effect", ({ zone, visibility }) => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const source = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ parts: {
            AbilityPart_ChooseObjects: {
                selection: { zone, zoneOf: "THIS.controller", predicate: { cardType: CardType.Creature } },
                prompt: "Choose a creature card to return.", saveAs: "CHOSEN", outSignal: "RETURN",
            },
            AbilityPart_Effect_ChangeZones: { inSignal: "RETURN", target: "CHOSEN", destination: ZoneKind.Hand },
        } }],
    }, player, player.battlefield);
    const [ability] = source.abilities;
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player[zone]);
    const forest = addTestCard(cardData[FOREST], player, player[zone]);
    addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent[zone]);

    ability.fireSignal("default");
    const choice = game.pendingResolutionChoice;
    expect(choice.visibility).toBe(visibility);
    expect(choice.options).toEqual([bears]);
    choice.submit(opponent, [bears]);
    choice.submit(player, [forest]);
    expect(game.pendingResolutionChoice).toBe(choice);
    choice.submit(player, [bears]);
    expect(ability.slate.CHOSEN).toEqual([bears]);
    expect(player.hand.objects.map(object => object.card)).toEqual([bears.card]);

    ability.fireSignal("default");
    expect(game.hasPendingPlayerInput).toBe(false);
    expect(ability.slate.CHOSEN).toEqual([]);
});

test("choosing an attachment recipient checks enchant restrictions and allows untargetable permanents", () => {
    Game.init();
    const player = game.addPlayer([]);
    const land = addTestCard(cardData[FOREST], player, player.battlefield);
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_Attach: { inSignal: "ATTACH", target: "CHOSEN", predicate: { cardType: CardType.Land } },
        AbilityPart_ChooseObjects: { selection: { zone: ZoneKind.Battlefield }, attachmentFrom: "THIS",
            prompt: "Choose a land.", saveAs: "CHOSEN", outSignal: "ATTACH" },
    } }] }, player, player.battlefield);
    addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const forbidTarget = (check: EventCheck) => check.removeWhere(event => event instanceof GameEvent_CheckTarget && event.target === land);
    gameEventManager.onCheck(forbidTarget);
    try {
        expect(gameEventManager.checkEvent(new GameEvent_CheckTarget(source, land))).toBe(false);
        source.abilities[0].fireSignal("default");
        const choice = game.pendingResolutionChoice;
        expect(choice.options).toEqual([land]);
        choice.submit(player, [land]);
        expect(source.attachedTo).toBe(land);
    } finally {
        gameEventManager.offCheck(forbidTarget);
    }
});

test("the controller can designate which opponent makes an object choice", () => {
    Game.init();
    const player = game.addPlayer([]);
    const first = game.addPlayer([]);
    const second = game.addPlayer([]);
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_ChooseOpponent: { saveAs: "OPPONENT", outSignal: "CHOOSE" },
        AbilityPart_ChooseObjects: {
            inSignal: "CHOOSE", player: "OPPONENT", selection: { zone: ZoneKind.Battlefield },
            prompt: "Choose a permanent.", saveAs: "PERMANENT",
        },
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    ability.fireSignal("default");
    const opponents = game.pendingOptionChoice;
    expect(opponents.options).toEqual([`Player ${first.id}`, `Player ${second.id}`]);
    opponents.submit(first, 1);
    opponents.submit(player, 2);
    expect(game.pendingOptionChoice).toBe(opponents);
    opponents.submit(player, 1);
    const choice = game.pendingResolutionChoice;
    expect(choice.player).toBe(second);
    choice.submit(first, [source]);
    expect(game.pendingResolutionChoice).toBe(choice);
    choice.submit(second, [source]);
    expect(ability.slate.PERMANENT).toEqual([source]);
});

test("choosing multiple library cards saves the whole selection before signalling the next part", () => {
    Game.init();
    const player = game.addPlayer([]);
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_ChooseObjects: {
            selection: { zone: ZoneKind.Library, zoneOf: "THIS.controller" }, count: "COUNT",
            prompt: "Choose two cards.", saveAs: "CARDS", outSignal: "CHOSEN", ifUnable: "TOO_FEW",
        },
        AbilityPart_SaveValue: [
            { inSignal: "CHOSEN", literal: true, saveAs: "SUCCESS" },
            { inSignal: "TOO_FEW", literal: false, saveAs: "SUCCESS" },
        ],
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    const first = addTestCard(cardData[FOREST], player, player.library);
    const second = addTestCard(cardData[GRIZZLY_BEARS], player, player.library);
    ability.slate.COUNT = [2];
    ability.fireSignal("default");
    game.pendingResolutionChoice.submit(player, [second]);
    expect(ability.slate.SUCCESS).toBeUndefined();
    const choice = game.pendingResolutionChoice;
    expect(choice.options).toEqual([first]);
    expect(choice.visibility).toBe(CardChoiceVisibility.Private);
    choice.submit(player, [first]);
    expect(ability.slate.CARDS).toEqual([second, first]);
    expect(ability.slate.SUCCESS).toEqual([true]);
    expect(player.library.objects).toEqual([first, second]);

    ability.slate.COUNT = [3];
    ability.fireSignal("default");
    expect(game.pendingResolutionChoice).toBeNull();
    expect(ability.slate.CARDS).toEqual([]);
    expect(ability.slate.SUCCESS).toEqual([false]);
});

test("controller fallback selects the first resolved player and selects nothing if all are missing", () => {
    Game.init();
    const owner = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_SelectObjects: { target: "LAND", controlledBy: { firstOf: ["FIRST", "SECOND"] }, saveAs: "MATCH" },
    } }] }, owner, owner.battlefield);
    const [ability] = source.abilities;
    ability.slate.LAND = [land];
    const select = () => {
        ability.fireSignal("default");
        return ability.slate.MATCH;
    };
    expect(select()).toEqual([]);
    ability.slate.SECOND = [opponent];
    expect(select()).toEqual([land]);
    ability.slate.FIRST = [owner];
    expect(select()).toEqual([]);
});

test("selection and targeting share a live chosen-colour predicate", () => {
    Game.init();
    const player = game.addPlayer([]);
    const bears = cardData[GRIZZLY_BEARS];
    const twoColours = addTestCard({ ...bears, colours: ["W", "G"] }, player, player.battlefield);
    const predicate = { colour: { from: "COLOUR" } };
    const source = addTestCard({ ...bears, abilities: [{ parts: {
        AbilityPart_SelectObjects: { continuous: true, zone: ZoneKind.Battlefield, predicate, saveAs: "MATCHES" },
        AbilityPart_Target: { targets: [{ zone: ZoneKind.Battlefield, predicate, saveAs: "TARGET" }] },
    } }] }, player, player.battlefield);
    const { slate, targeter } = source.abilities[0];
    expect(slate.MATCHES).toEqual([]);
    expect(targeter.canTarget(twoColours)).toBe(false);
    slate.COLOUR = ["G"];
    expect(slate.MATCHES).toEqual([twoColours, source]);
    slate.COLOUR = ["W"];
    expect(slate.MATCHES).toEqual([twoColours]);
    expect(targeter.canTarget(twoColours)).toBe(true);
    expect(targeter.canTarget(source)).toBe(false);
});

test("choosing any number of battlefield objects stores the selected subset, including an empty choice", () => {
    Game.init();
    const player = game.addPlayer([]);
    const bear = cardData[GRIZZLY_BEARS];
    const source = addTestCard({ ...bear, abilities: [{ parts: {
        AbilityPart_ChooseObjects: {
            selection: { zone: ZoneKind.Battlefield, predicate: { cardType: CardType.Creature }, excludeSource: true },
            anyNumber: true, saveAs: "CHOSEN", prompt: "Choose creatures.", outSignal: "DONE",
        },
        AbilityPart_SaveValue: { inSignal: "DONE", literal: true, saveAs: "FINISHED" },
    } }] }, player, player.battlefield);
    const first = addTestCard(bear, player, player.battlefield);
    const second = addTestCard(bear, player, player.battlefield);
    const [ability] = source.abilities;

    ability.fireSignal("default");
    const choice = game.pendingResolutionChoice;
    expect(choice.options).toEqual([first, second]);
    expect(choice.canChoose([source])).toBe(false);
    expect(choice.canChoose([first, first])).toBe(false);
    expect(choice.canChoose([first, second])).toBe(true);
    choice.submit(player, [second]);
    expect(ability.slate.CHOSEN).toEqual([second]);
    expect(ability.slate.FINISHED).toEqual([true]);

    ability.fireSignal("default");
    game.pendingResolutionChoice.submit(player, []);
    expect(ability.slate.CHOSEN).toEqual([]);
    expect(game.pendingResolutionChoice).toBeNull();
});
