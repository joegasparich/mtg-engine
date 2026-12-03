import { Ability } from "@engine/abilities/Ability";
import { getBasicLandMana } from "@engine/abilities/BasicLandMana";
import Card,{ CardKind } from "@engine/Card";
import type { SummoningSicknessAction } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CounterKind } from "@engine/Counters";
import { faceDownCreature,type Characteristics } from "@engine/effects/Layers";
import { CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import { ManaUtility,type ManaCost } from "@engine/mana";
import type Player from "@engine/Player";
import type { observeCard } from "@engine/PlayerObservation";
import type { ActionTarget } from "@engine/actions";
import type { Zone } from "@engine/Zone";
import { ZoneKind } from "@engine/Zone";
import { cardData,tokenDefinitions } from "~/index";
import type { CardDef,Keyword } from "~/defs";

export type VisibleCard = ReturnType<typeof observeCard>;

const catalogue = [...cardData, ...Object.values(tokenDefinitions)];
const concealed: CardDef = { name: "Hidden card", cost: "", image_url: "", artist: "",
    power: 0, toughness: 0, types: [], abilities: [] };

function definition(name?: string, image?: string) {
    return name ? catalogue.find(def => def.name === name && def.image_url === image)
        ?? catalogue.find(def => def.name === name) ?? { ...concealed, name, image_url: image ?? "" } : concealed;
}

export type CardProjection = {
    object: CardObject;
    zone?: Zone;
    key?: string;
    update(data?: VisibleCard, zone?: Zone): void;
};

export function projectCard(id: number, owner: Player, zone?: Zone, data?: VisibleCard, publicName?: string): CardProjection {
    const card = new Card(data?.faceDown && !data.inspectedName ? faceDownCreature : definition(data?.printedName ?? data?.name ?? publicName, data?.image),
        owner, data?.kind ?? CardKind.Card);
    // These objects supply the existing renderer's accessors. They never enter the
    // rules engine, register abilities, or resolve actions in this document.
    const shell = new Card(concealed, owner, card.kind);
    const object = zone?.kind === ZoneKind.Battlefield ? new Permanent(shell, owner)
        : zone?.kind === ZoneKind.Stack ? new Spell(shell, owner, []) : new CardObject(shell);
    let state: Characteristics;
    let current: VisibleCard | undefined;
    let swappableFace: Readonly<CardDef>;
    let counters: ReadonlyMap<CounterKind, number>;
    let controller: Player;
    let attachedTo: CardObject;
    let targets: readonly ActionTarget[] = [];
    let location = zone;
    let signature: string;
    Object.defineProperties(object, {
        id: { value: id },
        card: { value: card },
        characteristics: { get: () => state },
        physicalZone: { get: () => location },
        zone: { get: () => current?.phasedOut ? undefined : location },
        phasedOut: { get: () => !!current?.phasedOut },
        faceDown: { get: () => !!current?.faceDown },
        displayName: { get: () => current?.name ?? publicName ?? concealed.name },
        counters: { get: () => counters },
        controller: { get: () => controller, set: value => { controller = value; state.controller = value; } },
        printedFace: { get: () => swappableFace },
        isCopy: { get: () => !!current?.faceName && current.faceName !== current.printedName },
        tapped: { get: () => !!current?.tapped },
        damageTaken: { get: () => current?.damage ?? 0 },
        attachedTo: { get: () => attachedTo, set: value => { attachedTo = value; } },
        targets: { get: () => targets, set: value => { targets = value; } },
        hasSummoningSickness: { value: (action: SummoningSicknessAction) => current?.sickness?.includes(action) ?? false },
    });

    const projection: CardProjection = {
        object, zone,
        update(data, nextZone) {
            projection.zone = location = nextZone;
            const next = JSON.stringify(data);
            if (state && next === signature) return;
            signature = next;
            current = data;
            projection.key = data?.printedName ?? data?.name ?? publicName;
            const base = data?.faceDown ? faceDownCreature : definition(data?.faceName ?? data?.name ?? publicName, data?.image);
            swappableFace = base;
            Object.defineProperty(card, "def", { value: data?.faceDown && !data.inspectedName
                ? faceDownCreature : definition(data?.printedName ?? data?.name ?? publicName, data?.image), configurable: true });
            const colours = new Set(data?.colours);
            const modes = base.spellModes;
            const types = data?.types ?? base.types;
            const landMana = (data?.subtypes ?? []).map(getBasicLandMana).filter(Boolean);
            const printed = [...base.abilities ?? [], ...landMana, ...modes?.flatMap(mode => mode.abilities) ?? []];
            const abilities = (data?.renderAbilities ?? data?.rules.map(text => ({ text, keyword: undefined as Keyword | undefined })) ?? [])
                .map(({ text, keyword }) => {
                    const ability = new Ability(object);
                    const original = printed.find(candidate => keyword ? candidate.keyword === keyword : candidate.rulesText === text)
                        ?? { keyword, rulesText: text, parts: {} };
                    ability.originalDefinition = ability.def = original;
                    ability.getRulesText = () => text;
                    return ability;
                });
            state = {
                definition: base, name: data?.name ?? base.name, types, subtypes: data?.subtypes ?? base.subtypes ?? [],
                supertypes: data?.supertypes ?? base.supertypes ?? [], wordReplacements: [], colours, baseColours: colours,
                controller, power: data?.power ?? base.power, toughness: data?.toughness ?? base.toughness,
                basePower: data?.basePower ?? base.power, baseToughness: data?.baseToughness ?? base.toughness,
                cost: base.cost ? [...ManaUtility.parseManaString<ManaCost>(base.cost)] : undefined, abilities,
            };
            counters = new Map(Object.entries(data?.counters ?? {}).map(([key, count]) => [key as CounterKind, count]));
            object.faceDownInfo = data?.faceDownDescription ? { id, description: data.faceDownDescription } : undefined;
        },
    };
    projection.update(data, zone);
    return projection;
}

export function projectStackAbility(id: number, owner: Player, source: CardObject, text: string, stack: Zone) {
    const display = new Ability(source);
    display.originalDefinition = display.def = { rulesText: text, parts: {} };
    const ability = new StackAbility(owner, source, display, "");
    Object.defineProperties(ability, {
        id: { value: id },
        ability: { value: display },
        physicalZone: { value: stack },
        targets: { value: [], writable: true },
    });
    return ability;
}
