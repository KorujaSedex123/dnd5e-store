# 🧩 D&D 5e: Store Developer API

Public APIs exposed by **D&D 5e: Store** (`dnd5e-store`) for macros and third-party modules: the global `Store` object and lifecycle hooks (`formatPrice`, `prePurchase`, `purchase`, `sell`). For setup and day-to-day usage, see the [README](../README.md) and the [full guide](WIKI.md).

## Macros: `Store`

`Store` is attached to `globalThis` once the world is ready.

| Call | Who | What it does |
|---|---|---|
| `Store.Open(options)` | Any user | Opens the store for the caller. Optional `{ profile }` loads a saved profile or built-in preset before opening (GM or linked token). |
| `Store.Show({ username, store })` | GM only | Opens the store on connected player clients. Both options are optional. |
| `Store.EditTags()` | GM only | Opens the drag-and-drop Item Tagger (edits native `system.price`, `system.rarities`, and `flags.dnd5e-store.header`). |
| `Store.GetProfiles()` | Any user | Returns an array of all available store profile and built-in starter preset names. |
| `Store.Restock(profileName)` | GM only | Restocks all limited-stock items for the given profile (or active profile if omitted) back to their configured defaults. |

`Store.Show` options:

- `username` (string): open the store only for that player's Foundry display name. Omit to open for all connected players.
- `store` (string): case-sensitive name of a saved store profile or built-in starter preset to load before opening. Omit to keep the active profile.

```js
// Open the store locally with a specific preset/profile
await Store.Open({ profile: "Blacksmith" });

// Open the store for everyone using the "Apothecary" profile
await Store.Show({ store: "Apothecary" });

// Open the current store only for one player
await Store.Show({ username: "Player2" });

// List profiles and trigger a scheduled restock
const profiles = Store.GetProfiles();
await Store.Restock("General Store");
```

## Hooks

### `dnd5e-store.formatPrice`

Fires synchronously whenever the store formats a price or actor balance for display across the store window, item rows, dialogs, negotiation windows, and chat cards. Mutate `data.text` synchronously before returning (Promises are not awaited).

| Field | Type | Meaning |
|---|---|---|
| `amount` | number | Price or wealth value in integer **copper pieces (`cp`)**. |
| `label` | boolean | `false` on compact displays next to a coin icon; `true` where the full formatted label is shown in text. |
| `mode` | string | Active currency mode: `"all"`, `"single"`, or `"disabled"`. |
| `singleCurrency` | string | Configured single currency key (`"pp"`, `"gp"`, `"ep"`, `"sp"`, or `"cp"`). |
| `text` | string | Default formatted price string (e.g., `"15 gp"`, `"1 gp 5 sp"`, `"5 sp"`). Replace with plain text only (do not inject HTML). |

```js
Hooks.on("dnd5e-store.formatPrice", data => {
    const gp = (data.amount / 100).toFixed(2).replace(/\.?0+$/, "");
    data.text = `${gp} GP`;
});
```

### `dnd5e-store.prePurchase`

Cancellable hook fired before a purchase executes. Return `false` to block the purchase.

```js
Hooks.on("dnd5e-store.prePurchase", ({ actor, item, quantity, totalPriceCp, source }) => {
    // Return false to cancel the purchase
});
```

### `dnd5e-store.purchase`

Fired after a purchase completes (coins deducted, item added/stacked, stock updated).

```js
Hooks.on("dnd5e-store.purchase", ({ actor, item, quantity, totalPriceCp, source }) => {
    console.log(`${actor.name} bought ${quantity}x ${item.name} for ${totalPriceCp} cp`);
});
```

### `dnd5e-store.sell`

Fired after a player or party sells one or more units of an item to the store.

```js
Hooks.on("dnd5e-store.sell", ({ actor, itemName, quantity, totalPriceCp, source }) => {
    console.log(`${actor.name} sold ${quantity}x ${itemName} for ${totalPriceCp} cp`);
});
```

Price input fields (GM inline price overrides, negotiation offers, vendor gold reserve, and transfers) accept flexible strings via `parsePriceInput` such as `"15 gp"`, `"1 gp 5 sp"`, `"5sp"`, localized `CONFIG.DND5E.currencies` abbreviations (e.g. `"po"`, `"pp"`, `"pc"`), or bare numbers interpreted in the active currency unit.
