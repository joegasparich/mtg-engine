import type { Characteristics } from "@engine/effects/Layers";
import { BasicLandType,type CardDef,Keyword,cardColours,colourNames } from "~/defs";
import { keywordData } from "~/index";
import { abilityRulesText,renderRulesText } from "~/rulesWords";

// CR 702. The hover UI and player observations use these explanations alongside the card's rules text.
const reminders: Record<Keyword, string> = {
    [Keyword.Banding]: "Creatures with banding and up to one without it can attack as a band. If one is blocked, all are blocked. When a creature with banding blocks or is blocked, you choose how the opposing creatures assign their combat damage.",
    [Keyword.BandsWithOther]: "Creatures matching the stated description can attack as a band if one has this ability. If two matching creatures, one with this ability, block or are blocked by the same creature, you assign that opposing creature's combat damage.",
    [Keyword.Defender]: "This creature can’t attack.",
    [Keyword.DoubleStrike]: "This creature deals both first-strike and regular combat damage.",
    [Keyword.Fear]: "Only artifact creatures and black creatures can block this creature.",
    [Keyword.FirstStrike]: "This creature deals combat damage before creatures without first strike or double strike.",
    [Keyword.Flying]: "Only creatures with flying or reach can block this creature.",
    [Keyword.Haste]: "This creature can attack and use its tap or untap abilities as soon as it comes under your control.",
    [Keyword.Indestructible]: "This permanent can’t be destroyed. Lethal damage doesn’t destroy it.",
    [Keyword.Rampage]: "When this creature becomes blocked, it gets the stated bonus to power and toughness until end of turn for each creature blocking it beyond the first.",
    [Keyword.Reach]: "This creature can block creatures with flying.",
    [Keyword.Shroud]: "This permanent can’t be the target of spells or abilities.",
    [Keyword.Trample]: "After assigning lethal damage to its blockers, this attacker can assign excess damage to the player, planeswalker, or battle it’s attacking.",
    [Keyword.Vigilance]: "Attacking doesn’t cause this creature to tap.",
};

// CR 702.5, 702.14, 702.16 and 701.19. These appear directly in ability text.
const textReminders = new Map<string, string>([
    ["Enchant", "Choose a target matching this description as you cast the Aura. It enters attached to that target."],
    ["Desertwalk", "This creature can’t be blocked if the defending player controls a Desert."],
    ["Regenerate", "The next time the permanent would be destroyed this turn, tap it, remove it from combat, and remove all damage marked on it instead."],
]);
for (const type of Object.values(BasicLandType))
    textReminders.set(`${type}walk`, renderRulesText(`This creature can’t be blocked if the defending player controls {land:${type}:article}.`));
for (const colour of cardColours) {
    const name = colourNames[colour].toLowerCase();
    textReminders.set(`Protection from ${name}`, `This permanent can’t be damaged, enchanted, equipped, blocked, or targeted by anything ${name}.`);
}

export function keywordRemindersFor(card: Pick<Characteristics, "abilities" | "wordReplacements"> | Pick<CardDef, "abilities">) {
    const abilities = "wordReplacements" in card
        ? card.abilities.map(ability => ({ keyword: ability.def.keyword, text: ability.getRulesText(card.wordReplacements) }))
        : (card.abilities ?? []).map(ability => ({ keyword: ability.keyword, text: abilityRulesText(ability) }));
    const entries = new Map<string, string>();
    for (const { keyword, text } of abilities) {
        if (keyword) {
            entries.set(text || keywordData[keyword].rulesText, reminders[keyword]);
            continue;
        }
        for (const line of text.split("\n")) {
            const title = /^(?:[^":]+: )?Regenerate\b/.test(line) ? "Regenerate" : line;
            const reminder = textReminders.get(title.startsWith("Enchant ") ? "Enchant" : title);
            if (reminder) entries.set(title, reminder);
        }
    }
    return entries;
}
