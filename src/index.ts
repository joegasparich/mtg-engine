import cardJSON from "../cards.json";
import leaJSON from "../cards_lea.json";
import lebJSON from "../cards_leb.json";
import arnJSON from "../cards_arn.json";
import atqJSON from "../cards_atq.json";
import legJSON from "../cards_leg.json";
import tokenJSON from "../tokens.json";
import keywordJSON from "../keyword_abilities.json";
import { AbilityDef,CardDef,Keyword } from "./defs";

export const cardData = [...cardJSON, ...leaJSON, ...lebJSON, ...arnJSON, ...atqJSON, ...legJSON] as CardDef[];
export const keywordData = keywordJSON as Record<Keyword, AbilityDef>;

export type TokenDefinition = keyof typeof tokenJSON;
export const tokenDefinitions = tokenJSON as Record<TokenDefinition, CardDef>;
