export enum ExtremumOperator {
    Least = "least",
    Greatest = "greatest",
}

export function optionsAtExtremum<T>(options: Iterable<T>, operator: ExtremumOperator, valueOf: (option: T) => number | undefined) {
    let best: number | undefined;
    const tied: T[] = [];
    for (const option of new Set(options)) {
        const value = valueOf(option);
        if (value === undefined) continue;
        if (best === undefined || (operator === ExtremumOperator.Least ? value < best : value > best)) {
            best = value;
            tied.length = 0;
        }
        if (value === best) tied.push(option);
    }
    return tied;
}
