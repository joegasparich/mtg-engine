function isEmpty(value: unknown) {
    if (value == null) return true;
    if (typeof value === "string") return !value.trim();
    if (Array.isArray(value)) return value.length === 0;
    return typeof value === "object" && Object.keys(value).length === 0;
}

function compact(value: unknown): unknown {
    // Array positions can carry meaning, such as colours in a mana pool.
    if (Array.isArray(value)) return value.map(compact);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).flatMap(([key, field]) => {
        if (key === "saltScore") return [];
        const child = compact(field);
        return isEmpty(child) ? [] : [[key, child]];
    }));
}

export function compactModelInput<T extends object>(data: T): T {
    return compact(data) as T;
}
