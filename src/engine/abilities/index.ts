import { CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import { game } from "@engine/Game";
import { ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { CombatManager } from "@engine/CombatManager";
import { TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { type AbilityDef,CardType,isAbilityDef } from "~/defs";
import { Ability } from ".";

export { Ability } from "./Ability";
export { AbilityPart } from "./parts/AbilityPart";
export { AbilityPart_Activate } from "./parts/activate/AbilityPart_Activate";
export { AbilityPart_Effect } from "./parts/effect/AbilityPart_Effect";
export { AbilityPart_Effect_AddMana } from "./parts/effect/AbilityPart_Effect_AddMana";
export { AbilityPart_Trigger } from "./parts/trigger/AbilityPart_Trigger";

import { keywordData } from "~/index";
import { createAbilityPart } from "./registry";
import { bindPartConfig } from "./bindPartConfig";

// Ensures all parts are imported, since we are instantiating them by reflection
import.meta.glob("./parts/**/*.ts", { eager: true });

export type GrammarKey = string;
export const HardcodedSignals = {
    SpellResolve: "SPELL_RESOLVE",
};

function expandParts(parts: AbilityDef["parts"]): [string, object][] {
    return Object.entries(parts ?? {}).flatMap(([name, config]): [string, object][] => {
        if (name !== "SimpleAura")
            return Array.isArray(config) ? config.map(part => [name, part]) : [[name, config]];

        const { predicate,controlledBy,opponentControlled } = parts.SimpleAura;
        const target = "ENCHANTED";
        const attachment = "ATTACHMENT";
        return [
            ["AbilityPart_AuraTarget", { targets: [{ saveAs: target, predicate, controlledBy, validTargets: [TargetTypeKeys.Permanent] }] }],
            ["AbilityPart_Attach", { inSignal: HardcodedSignals.SpellResolve, target, saveAs: attachment, predicate, controlledBy, opponentControlled }],
            ["AbilityPart_Aura", { attachmentFrom: attachment }],
        ];
    });
}

export function makeAbility(def: AbilityDef, source: CardObject, grantedBy?: CardObject): Ability {
    const ability = new Ability(source, grantedBy, def.initialSlate);

    ability.originalDefinition = ability.def = def;

    if (def.keyword)
        ability.def = keywordData[def.keyword];

    const boundConfigs = new WeakMap<object, object>();
    for (const [className, config] of expandParts(ability.def.parts)) {
        const part = createAbilityPart(className, bindPartConfig(config, ability, boundConfigs));
        if (part)
            ability.addPart(part);
    }

    return ability;
}

// CR 113.7a: An occurrence has its own inputs and retains the source's text at trigger time.
export function copyAbilityForResolution(ability: Ability, controller: Player, inputs: Ability["slate"]) {
    const copy = makeAbility(ability.originalDefinition, ability.source, ability.grantedBy);
    const words = ability.wordReplacements;
    copy.wordSource = () => words;
    for (const [key, value] of Object.entries({ ...ability.slate, ...inputs }))
        copy.slate[key] = Array.isArray(value) ? [...value] : value;
    copy.slate.CONTROLLER = [controller];
    return copy;
}

export enum GrammarProperty {
    Controller = "controller",
    Owner = "owner",
    Life = "life",
    AttachedTo = "attachedTo",
    DefendingPlayer = "defendingPlayer",
    ManaValue = "manaValue",
    Power = "power",
    Toughness = "toughness",
    ChosenX = "chosenX",
    AdditionalCostCard = "additionalCostCard",
    Colours = "colours",
    BaseColours = "baseColours",
}

export function resolveAbilityGrammar(key: GrammarKey, ability: Ability): unknown {
    const [variable, ...properties] = key.split(".");
    let result: unknown = ability.readSlateValues(variable)[0];
    // 602.2a: During target selection the activating player will control the stack ability.
    if (variable === "CONTROLLER" && !result) result = ability.activator;
    if (variable === "ACTIVE_PLAYER") result = game.currentTurnPlayer();
    for (const property of properties) {
        if (result instanceof Player && property === GrammarProperty.Life) {
            result = result.life;
            continue;
        }
        if (result instanceof StackAbility && property === GrammarProperty.Controller) {
            result = result.controller;
            continue;
        }
        if (!(result instanceof CardObject))
            return undefined;
        switch (property) {
            case GrammarProperty.Controller:
                result = result.controller ?? result.owner;
                break;
            case GrammarProperty.Owner:
                result = result.owner;
                break;
            case GrammarProperty.DefendingPlayer:
                // CR 508.1k, 508.5: Each confirmed attacker has its own defending player.
                result = result instanceof Permanent && CombatManager.isAttacking(result)
                    ? CombatManager.attackingCreatures.get(result) : undefined;
                break;
            case GrammarProperty.AttachedTo:
                // 303.4m and 608.2h: A retired source keeps its last known attachment.
                result = result instanceof Permanent ? result.attachedTo : undefined;
                break;
            case GrammarProperty.ManaValue:
                result = ManaUtility.getManaValue(result.cost);
                break;
            case GrammarProperty.Power:
                // CR 107.2 and 208.3: A calculation uses zero for a noncreature permanent's power.
                result = result instanceof Permanent && !result.hasType(CardType.Creature) ? 0 : result.power;
                break;
            case GrammarProperty.Toughness:
                result = result.toughness;
                break;
            case GrammarProperty.Colours:
                result = [...result.colours];
                break;
            case GrammarProperty.BaseColours:
                result = [...result.characteristics.baseColours];
                break;
            case GrammarProperty.AdditionalCostCard:
                result = result instanceof Spell ? result.additionalCostCard : undefined;
                break;
            case GrammarProperty.ChosenX:
                // 107.3a: Use the X announced for this particular spell.
                result = result.chosenX;
                break;
            default:
                return undefined;
        }
    }

    return result;
}

export function resolveAbilityGrant(ability: Ability, grant: GrammarKey | AbilityDef, passValues?: readonly string[]): AbilityDef | undefined {
    const definition = typeof grant === "string" ? resolveAbilityGrammar(grant, ability) : grant;
    if (!isAbilityDef(definition))
        return;
    return withPassedValues(definition, ability, passValues);
}

export function withPassedValues(definition: AbilityDef, ability: Ability, passValues?: readonly string[]): AbilityDef {
    if (!passValues?.length)
        return definition;

    const initialSlate = { ...definition.initialSlate };
    for (const key of passValues)
        initialSlate[key] = [...(ability.slate[key] ?? [])];
    return { ...definition, initialSlate };
}
