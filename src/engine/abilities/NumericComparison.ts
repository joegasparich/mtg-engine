import type { GrammarKey } from "./index";

export enum ComparisonOperator {
    LessThan = "<",
    LessThanOrEqual = "<=",
    GreaterThan = ">",
    EqualTo = "=",
}

export interface NumericComparison {
    operator: ComparisonOperator;
    compareTo: number | GrammarKey;
}

export function matchesComparison(value: unknown, { operator, compareTo }: NumericComparison): boolean {
    if (typeof value !== "number" || typeof compareTo !== "number")
        return false;
    switch (operator) {
        case ComparisonOperator.LessThan: return value < compareTo;
        case ComparisonOperator.LessThanOrEqual: return value <= compareTo;
        case ComparisonOperator.GreaterThan: return value > compareTo;
        case ComparisonOperator.EqualTo: return value === compareTo;
    }
}
