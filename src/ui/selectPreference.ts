export function selectPreference<T extends string>(select: HTMLSelectElement, key: string, options: [label: string, value: T][], initial: T) {
    for (const [label, value] of options) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        select.append(option);
    }
    select.value = initial;
    try {
        const saved = localStorage.getItem(key);
        if (options.some(([, value]) => value === saved)) select.value = saved;
    } catch { /* Storage is optional. */ }
    select.addEventListener("change", () => {
        try { localStorage.setItem(key, select.value); } catch { /* Apply for this game. */ }
    });
    return () => select.value as T;
}
