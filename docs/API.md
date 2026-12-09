# 🧩 D&D 5e: Store Developer API

Public APIs exposed by **D&D 5e: Store** (`dnd5e-store`) for macros and third-party modules: the global `Store` helper and the `dnd5e-store.formatPrice` hook. For setup and day-to-day usage, see the [README](../README.md) and the [full guide](WIKI.md).

## Macros: `Store`

`Store` is attached to `globalThis` once the world is ready.

| Call | Who | What it does |
|---|---|---|
| `Store.Open()` | Any user | Opens the store for the caller. A player without a linked character sees the store in read-only mode, and a notice is whispered to GMs and that player. |
| `Store.Show({ username, store })` | GM only | Opens the store on connected player clients. Both options are optional. |
| `Store.EditTags()` | GM only | Opens the drag-and-drop Item Tagger (edits native `system.price`, `system.rarities`, and `flags.dnd5e-store.header`). |

`Store.Show` options:

- `username` (string): open the store only for that player's Foundry display name. Omit to open for all connected players.
- `store` (string): case-sensitive name of a saved store profile to load before opening. Omit to keep the active profile.

```js
// Open the store for everyone using the "Blacksmith" profile
await Store.Show({ store: "Blacksmith" });

// Open the current store only for one player
await Store.Show({ username: "Player2" });

// Load a profile and open it for one player
await Store.Show({ store: "Tavern", username: "Alice" });
```

## Hook: `dnd5e-store.formatPrice`

Fires whenever the store formats a price or actor balance for display across the store window, item rows, dialogs, negotiation windows, and chat cards. Listeners run synchronously in registration order; returning `false` does not stop subsequent listeners. Mutate `data.text` synchronously before returning (Promises are not awaited).

The hook receives one mutable object:

| Field | Type | Meaning |
|---|---|---|
| `amount` | number | Price or wealth value in integer **copper pieces (`cp`)** (`1 gp = 100 cp`, `1 sp = 10 cp`, `1 ep = 50 cp`, `1 pp = 1000 cp`). |
| `label` | boolean | `false` on compact displays next to a coin icon; `true` where the full formatted label is shown in text. |
| `mode` | string | Active currency mode: `"all"`, `"single"`, or `"disabled"`. |
| `singleCurrency` | string | Configured single currency key (`"pp"`, `"gp"`, `"ep"`, `"sp"`, or `"cp"`). |
| `text` | string | Default formatted price string (e.g., `"15 gp"`, `"1 gp 5 sp"`, `"5 sp"`). Replace with plain text only (do not inject HTML). |

```js
// Example: display all prices in decimal gold pieces
Hooks.on("dnd5e-store.formatPrice", data => {
    const gp = (data.amount / 100).toFixed(2).replace(/\.?0+$/, "");
    data.text = `${gp} GP`;
});
```

Price input fields (GM inline price overrides, negotiation offers, and transfers) accept flexible strings via `parsePriceInput` such as `"15 gp"`, `"1 gp 5 sp"`, `"5sp"`, `"2 pp"`, or bare numbers interpreted in the active currency unit.
