import { ManaColour,type ManaCost,ManaUtility } from "@engine/mana";
import type { GrammarKey } from "@engine/abilities";
import type { NumericComparison } from "@engine/abilities/NumericComparison";
import type { PhaseIndex } from "@engine/Step";

type ClassName = string;

export enum PriorityCategory {
    All = "All",
    Removal = "Removal",
}

// Omitted tags never request a Smart priority stop.
export type PriorityPhases = PriorityCategory | readonly (keyof typeof PhaseIndex)[];

type ArtBounds = { x: number; y: number; width: number; height: number };

export enum CardSet {
    Alpha = "lea",
    Beta = "leb",
    Unlimited = "2ed",
    ArabianNights = "arn",
    Antiquities = "atq",
    Revised = "3ed",
    Legends = "leg",
    MagicPlayerRewards2003 = "p03",
    ThirtiethAnniversaryTokens = "t30a",
    DominariaUnitedTokens = "tdmu",
    ZendikarTokens = "tzen",
}

export enum CardRarity {
    Common = "common",
    Uncommon = "uncommon",
    Rare = "rare",
    Mythic = "mythic",
}

export interface CardDef {
    name: string,
    printing?: { set: CardSet; rarity: CardRarity },
    image_url: string,
    artCrop?: { regular: ArtBounds; token?: ArtBounds },
    artist: string,
    flavorText?: string,
    saltScore?: number | null,
    aiTips?: readonly string[],
    powerToughnessText?: string,
    types: readonly CardType[],
    supertypes?: readonly CardSupertype[],
    subtypes?: string[],
    colours?: readonly CardColour[],
    cost: string, // {3}{G}{G}
    xPaymentColour?: CardColour,
    power: number,
    toughness: number,
    abilities: AbilityDef[],
    priorityPhases?: PriorityPhases,
    spellModes?: readonly SpellModeDef[],
}

export function definitionColours(def: Readonly<CardDef>) {
    if (def.colours) return def.colours;
    const cost = ManaUtility.parseManaString<ManaCost>(def.cost ?? "");
    return cardColours.filter(colour => cost[ManaColour[colour]] > 0);
}

export type SpellModeDef = {
    abilities: readonly AbilityDef[];
};

export enum CardType {
    Land = "Land",
    Creature = "Creature",
    Sorcery = "Sorcery",
    Instant = "Instant",
    Artifact = "Artifact",
    Enchantment = "Enchantment",
}

export enum CardSupertype {
    Basic = "Basic",
    Legendary = "Legendary",
    World = "World",
}

export function isBasicLand({ types, supertypes }: Pick<CardDef, "types" | "supertypes">) {
    // CR 205.4c: A land with a basic land type can still be nonbasic.
    return types.includes(CardType.Land) && !!supertypes?.includes(CardSupertype.Basic);
}

export enum AttachmentSubtype {
    Aura = "Aura",
}

export enum BasicLandType {
    Plains = "Plains",
    Island = "Island",
    Swamp = "Swamp",
    Mountain = "Mountain",
    Forest = "Forest",
}

export enum NonbasicLandType {
    Desert = "Desert",
    UrzasMine = "Urza's Mine",
    UrzasPowerPlant = "Urza's Power-Plant",
    UrzasTower = "Urza's Tower",
}

export const cardColours = ["W", "U", "B", "R", "G"] as const;
export type CardColour = (typeof cardColours)[number];

export const colourNames: Record<CardColour, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };

export function isCardColour(value: unknown): value is CardColour {
    return typeof value === "string" && Object.hasOwn(colourNames, value);
}

export type CardPredicate = {
    cardName?: string;
    originalSet?: CardSet;
    manaValueEquals?: number | GrammarKey;
    power?: NumericComparison;
    toughness?: NumericComparison;
    cardType?: CardType;
    cardSupertype?: CardSupertype;
    keyword?: Keyword;
    anyOf?: readonly CardPredicate[];
    noneOf?: readonly CardPredicate[];
    onBattlefield?: boolean;
    token?: boolean;
    enchanted?: boolean;
    canBeSacrificed?: boolean;
    cardSubtype?: string;
    attackedThisTurn?: boolean;
    controlledSinceTurnStart?: boolean;
    colour?: CardColour | { from: GrammarKey };
    // Match the subtype before continuous type changes are applied.
    baseSubtype?: string;
    tapped?: boolean;
    hasManaAbility?: boolean;
    attacking?: boolean;
    blocking?: boolean;
    unblocked?: boolean;
};

export enum AbilityActivator {
    Any = "Any",
    Owner = "Owner",
    Opponent = "Opponent",
}

export type AbilityDef = {
    initialSlate?: Readonly<Record<string, readonly unknown[]>>;
    rulesText?: string;
    priorityPhases?: PriorityPhases;
    activateString?: string;
    activator?: AbilityActivator;
    activationModes?: readonly (Pick<AbilityDef, "parts"> & { rulesText: string })[];
    triggerModes?: readonly (Pick<AbilityDef, "parts"> & { rulesText: string })[];
    keyword?: Keyword;
    isManaAbility?: boolean;
    parts: Record<ClassName, object> & {
        SimpleAura?: { predicate?: CardPredicate; controlledBy?: GrammarKey; opponentControlled?: boolean };
    };
};

export function isAbilityDef(value: unknown): value is AbilityDef {
    return !!value && typeof value === "object"
        && (("parts" in value && !!value.parts && typeof value.parts === "object" && !Array.isArray(value.parts))
            || ("keyword" in value && Object.values(Keyword).some(keyword => keyword === value.keyword)));
}

export enum Keyword {
    Banding = "banding",
    BandsWithOther = "bands with other",
    Defender = "defender",
    DoubleStrike = "double strike",
    Fear = "fear",
    FirstStrike = "first strike",
    Flying = "flying",
    Haste = "haste",
    Indestructible = "indestructible",
    Rampage = "rampage",
    Reach = "reach",
    Shroud = "shroud",
    Trample = "trample",
    Vigilance = "vigilance",
}
