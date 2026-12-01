import { makeAbility } from "@engine/abilities";
import { GameEvent_AddMana } from "@engine/events/GameEvent_AddMana";
import { GameEvent_CheckTappedMana } from "@engine/events/GameEvent_CheckTappedMana";
import { GameRecordType } from "@engine/events/GameRecord";
import { GameEvent_ActivateAbility } from "@engine/events/GameEvent_ActivateAbility";
import type { GameEvent_LoseMana } from "@engine/events/GameEvent_LoseMana";
import { type GameEvent_RequestResolutionChoice,type ManaAbilityChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ type EventCheck,GameEventType } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { addTestCard,FOREST,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { ZoneKind } from "@engine/Zone";
import { type CardDef,CardType } from "~/defs";
import { cardData } from "~/index";

let caster: Player;
let opponent: Player;

beforeEach(() => {
    Game.init();
    caster = game.addPlayer([]);
    opponent = game.addPlayer([]);
    startMainPhase();
});

function castTestSpell(parts: CardDef["abilities"][number]["parts"]) {
    const spell = addTestCard({
        ...cardData[FOREST], name: "Test mana spell", cost: "", types: [CardType.Sorcery], subtypes: [],
        abilities: [{ parts: { AbilityPart_Target: { saveAs: "TARGET", validTargets: ["Player"] }, ...parts } }],
    }, caster, caster.hand);
    expect(game.stack.spellCast(caster, spell, [opponent])).toBe(true);
    passPriorityRound();
}

test("the instructed player chooses a legal mana ability from a selected permanent and activates it only once", () => {
    const permanent = addTestCard({
        ...cardData[FOREST], name: "Test artifact", types: [CardType.Artifact], subtypes: [],
        abilities: [
            { activateString: "{0}: Add {R}", isManaAbility: true, parts: {
                AbilityPart_Activate_Mana: { cost: "{0}" },
                AbilityPart_Effect_AddMana: { target: "THIS.controller", mana: "{R}" },
            } },
            { activateString: "{0}: Add one mana of any colour", isManaAbility: true, parts: {
                AbilityPart_Activate_Mana: { cost: "{0}" },
                AbilityPart_Effect_ChooseColour: { chooser: "THIS.controller", saveAs: "COLOUR", outSignal: "ADD_MANA" },
                AbilityPart_Effect_AddMana: { inSignal: "ADD_MANA", target: "THIS.controller", colourFrom: "COLOUR" },
            } },
            { activateString: "{T}: You gain 1 life", parts: {
                AbilityPart_Activate_Tap: {},
                AbilityPart_Effect_GainLife: { target: "THIS.controller", amount: 1 },
            } },
        ],
    }, opponent, opponent.battlefield);
    const forest = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
    let choice: ManaAbilityChoice;
    gameEventManager.onGamePerformed(GameEventType.RequestResolutionChoice, (event: GameEvent_RequestResolutionChoice) => {
        if (event.choice.kind === ResolutionChoiceKind.ManaAbility)
            choice = event.choice;
    });
    const activations = vi.fn();
    gameEventManager.records.on(GameRecordType.AbilityActivated, activations);

    castTestSpell({
        AbilityPart_SelectObjects: {
            inSignal: "SPELL_RESOLVE", zone: ZoneKind.Battlefield, controlledBy: "TARGET", predicate: { cardType: CardType.Artifact },
            saveAs: "ARTIFACTS", outSignal: "ACTIVATE_MANA",
        },
        AbilityPart_Effect_ActivateManaAbilities: { inSignal: "ACTIVATE_MANA", player: "TARGET", permanentsFrom: "ARTIFACTS" },
    });
    expect(game.priorityPlayer).toBeNull();
    expect(choice.player).toBe(opponent);
    expect(choice.options).toEqual(["Test artifact · {0}: Add {R}", "Test artifact · {0}: Add one mana of any colour"]);
    gameEventManager.addEvent(new GameEvent_ActivateAbility(opponent, permanent, permanent.abilities[0]));
    choice.submit(caster, 0);
    choice.submit(opponent, -1);
    expect(activations).not.toHaveBeenCalled();

    choice.submit(opponent, 1);
    expect(game.pendingColourChoice.player).toBe(opponent);
    expect(game.stack.objects).toHaveLength(1);
    game.pendingColourChoice.submit(opponent, "B");
    expect(activations).toHaveBeenCalledTimes(1);
    expect(permanent.tapped).toBe(false);
    expect(forest.tapped).toBe(false);
    expect(opponent.life).toBe(20);
    expect(opponent.manaPool).toEqual([0, 0, 1, 0, 0, 0]);
    expect(game.stack.objects).toHaveLength(0);
});

test("clearing mana saves the amount lost for another part to add", () => {
    const pool = opponent.manaPool;
    pool[ManaColour.Colourless] = 3;
    caster.manaPool[ManaColour.G] = 1;
    const losses: GameEvent_LoseMana[] = [];
    gameEventManager.onGamePerformed(GameEventType.LoseMana, (event: GameEvent_LoseMana) => losses.push(event));

    castTestSpell({
        AbilityPart_Effect_ClearManaPool: { inSignal: "SPELL_RESOLVE", target: "TARGET", saveAs: "LOST_MANA", outSignal: "ADD_MANA" },
        AbilityPart_Effect_AddMana: { inSignal: "ADD_MANA", target: "THIS.controller", manaFrom: "LOST_MANA" },
    });

    expect(losses).toHaveLength(1);
    expect(losses[0]).toMatchObject({ player: opponent, mana: [0, 0, 0, 0, 0, 3] });
    expect(opponent.manaPool).toBe(pool);
    expect(pool).toEqual([0, 0, 0, 0, 0, 0]);
    expect(caster.manaPool).toEqual([0, 0, 0, 0, 1, 3]);
});

test("a mana-type choice stores one mana and the receiving effect determines the amount and recipient", () => {
    const source = addTestCard(cardData[FOREST], caster, caster.battlefield);
    const ability = makeAbility({ initialSlate: { PRODUCED: [[0, 0, 0, 3, 0, 2]], RECIPIENT: [opponent] }, parts: {
        AbilityPart_Effect_ChooseManaType: { chooser: "THIS.controller", manaFrom: "PRODUCED", saveAs: "CHOSEN", outSignal: "ADD" },
        AbilityPart_Effect_AddMana: { inSignal: "ADD", target: "RECIPIENT", manaFrom: "CHOSEN", amount: 2 },
    } }, source);
    expect(ability.manaOutputOptions(opponent, "default")).toEqual([
        { mana: [0, 0, 0, 2, 0, 0], choices: [[0, 0, 0, 1, 0, 0]] },
        { mana: [0, 0, 0, 0, 0, 2], choices: [[0, 0, 0, 0, 0, 1]] },
    ]);
    expect(ability.slate.CHOSEN).toBeUndefined();
    ability.fireSignal("default");
    expect(game.pendingOptionChoice.options).toEqual(["{R}", "{C}"]);
    game.pendingOptionChoice.submit(caster, 1);
    expect(ability.slate.CHOSEN).toEqual([[0, 0, 0, 0, 0, 1]]);
    expect(opponent.manaPool[ManaColour.Colourless]).toBe(2);
    expect(caster.manaPool[ManaColour.Colourless]).toBe(0);
});

test("preventing the mana loss leaves the caster with no mana to add", () => {
    opponent.manaPool[ManaColour.U] = 1;
    const preventLoss = (check: EventCheck) => {
        check.removeWhere(event => event.type === GameEventType.LoseMana);
    };
    gameEventManager.onCheck(preventLoss);
    try {
        castTestSpell({
            AbilityPart_Effect_ClearManaPool: { inSignal: "SPELL_RESOLVE", target: "TARGET", saveAs: "LOST_MANA", outSignal: "ADD_MANA" },
            AbilityPart_Effect_AddMana: { inSignal: "ADD_MANA", target: "THIS.controller", manaFrom: "LOST_MANA" },
        });
    } finally {
        gameEventManager.offCheck(preventLoss);
    }

    expect(opponent.manaPool[ManaColour.U]).toBe(1);
    expect(caster.manaPool[ManaColour.U]).toBe(0);
});

test("tapped-for-mana records the combined output of one activation after replacements", () => {
    const land = addTestCard({ ...cardData[FOREST], subtypes: [], abilities: [{ isManaAbility: true, parts: {
        AbilityPart_Activate_Tap: {},
        AbilityPart_Effect_AddMana: [
            { target: "THIS.controller", mana: "{R}" },
            { target: "THIS.controller", mana: "{C}{C}" },
        ],
    } }] }, caster, caster.battlefield);
    const replace = (check: EventCheck) => {
        for (const event of check.events)
            if (event instanceof GameEvent_AddMana && event.mana[ManaColour.R])
                check.replace(event, new GameEvent_AddMana(caster, [1, 0, 0, 0, 0, 0]));
    };
    gameEventManager.onCheck(replace);
    try {
        gameEventManager.addEvent(new GameEvent_ActivateAbility(caster, land, land.abilities[0]));
        const taps = gameEventManager.records.thisTurn(GameRecordType.TappedForMana);
        expect(taps).toHaveLength(1);
        expect(taps[0]).toMatchObject({ permanent: land, player: caster, mana: [1, 0, 0, 0, 0, 2] });
    } finally {
        gameEventManager.offCheck(replace);
    }
});

test("a tapped-for-mana subject filters the payment preview and the resulting trigger", () => {
    const first = addTestCard(cardData[FOREST], caster, caster.battlefield);
    const second = addTestCard(cardData[FOREST], caster, caster.battlefield);
    const source = addTestCard({ ...cardData[FOREST], types: [CardType.Enchantment], subtypes: [], abilities: [{
        isManaAbility: true, parts: {
            AbilityPart_Trigger_TappedForMana: { subject: "LAND", playerAs: "PLAYER" },
            AbilityPart_Effect_AddMana: { target: "PLAYER", mana: "{B}" },
        },
    }] }, caster, caster.battlefield);
    const ability = source.abilities[0];
    const previewBlack = (land: typeof first) =>
        GameEvent_CheckTappedMana.plans(land, land.abilities[0])[0].mana[ManaColour.B];
    ability.slate.LAND = [first];
    expect([previewBlack(first), previewBlack(second)]).toEqual([1, 0]);
    ability.slate.LAND = [second];
    expect([previewBlack(first), previewBlack(second)]).toEqual([0, 1]);
    gameEventManager.addEvent(new GameEvent_ActivateAbility(caster, first, first.abilities[0]));
    expect(caster.manaPool[ManaColour.B]).toBe(0);
    gameEventManager.addEvent(new GameEvent_ActivateAbility(caster, second, second.abilities[0]));
    expect(caster.manaPool[ManaColour.B]).toBe(1);
});

test("the tap symbol and positive mana production are both required", () => {
    const nonTap = addTestCard({ ...cardData[FOREST], subtypes: [], abilities: [{ isManaAbility: true, parts: {
        AbilityPart_Activate_Mana: { cost: "{0}" },
        AbilityPart_Effect_AddMana: { target: "THIS.controller", mana: "{G}" },
    } }] }, caster, caster.battlefield);
    gameEventManager.addEvent(new GameEvent_ActivateAbility(caster, nonTap, nonTap.abilities[0]));
    const forest = addTestCard(cardData[FOREST], caster, caster.battlefield);
    const prevent = (check: EventCheck) => { check.removeWhere(event => event instanceof GameEvent_AddMana); };
    gameEventManager.onCheck(prevent);
    try {
        gameEventManager.addEvent(new GameEvent_ActivateAbility(caster, forest, forest.abilities[0]));
        expect(forest.tapped).toBe(true);
        expect(caster.manaPool[ManaColour.G]).toBe(1);
        expect(gameEventManager.records.thisTurn(GameRecordType.TappedForMana)).toEqual([]);
    } finally {
        gameEventManager.offCheck(prevent);
    }
});

test("a tapped mana ability that requires a choice reports its output after the player chooses", () => {
    const land = addTestCard({ ...cardData[FOREST], subtypes: [], abilities: [{ isManaAbility: true, parts: {
        AbilityPart_Activate_Tap: {},
        AbilityPart_Effect_ChooseColour: { chooser: "THIS.controller", saveAs: "COLOUR", outSignal: "ADD" },
        AbilityPart_Effect_AddMana: { inSignal: "ADD", target: "THIS.controller", colourFrom: "COLOUR" },
    } }] }, caster, caster.battlefield);
    gameEventManager.addEvent(new GameEvent_ActivateAbility(caster, land, land.abilities[0]));
    expect(gameEventManager.records.thisTurn(GameRecordType.TappedForMana)).toEqual([]);
    game.pendingColourChoice.submit(caster, "U");
    expect(gameEventManager.records.thisTurn(GameRecordType.TappedForMana).map(event => event.mana)).toEqual([[0, 1, 0, 0, 0, 0]]);
});
