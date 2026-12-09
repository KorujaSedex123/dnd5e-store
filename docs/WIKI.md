# 📖 D&D 5e: Store Full Guide

Detailed setup and configuration guide for GMs and players using **D&D 5e: Store** (`dnd5e-store`) on Foundry VTT v14 with `dnd5e` 6.0+. For a quick overview, see the [README](../README.md).

## Linking player characters

To buy and sell in the store, each player must have a linked Actor of type *character* assigned in Foundry VTT:

1. Right-click the player's name in the **Player List** (bottom-left corner).
2. Select **User Configuration**.
3. Locate the **Player Character** field and choose the character the user owns.
4. Ensure the user has **Owner** permission on that Actor.

Players without a linked character see a red warning banner and cannot make purchases.

## Opening the store

* **Scene Controls:** Open the **Token Controls** toolbar on the left and click **D&D 5e: Open Store** (balance scale icon). GMs also have a **Store: Item Tagger** button underneath it.
* **Linked NPC Token HUD:** If a store profile is linked to an NPC Actor in **Store Config → Vendor → Linked NPC Actor**, right-clicking that NPC's token on the canvas shows a balance-scale Store button in the Token HUD to open their shop directly.
* **Macro:** Any user can run `Store.Open()` (or `Store.Open({ profile: "Blacksmith" })`).
* **Sharing (GM):** Click **Show to Everyone** (globe) or **Show to Player** (user) in the store header, or run `Store.Show()` from a macro.

## Browsing, sorting, filtering & buying

* **Search & Sort:** Type in the search bar to filter the active tab, toggle the globe button to **Search All Tabs**, and use the sort dropdown (**Name**, **Price ↑**, **Price ↓**, **Rarity**).
* **Player Quick Filters:** Filter the list to **Affordable Only**, **Proficient Only**, **In Stock Only**, or **Favorites Only**.
* **Inline Gear Badges:** Items display color-coded rarity pills, bundle quantities (`×20`), charges, attunement icons, and proficiency warnings. Weapons matching your highest combat ability (`STR`/`DEX`) that you are proficient with display a gold crown.
* **Quantity & Stacking:** Use the quantity box next to **Buy** or **Sell** to purchase or sell multiple units at once. When **Stack Purchased Items** is enabled, stackable purchases merge automatically into existing inventory stacks, and a soft warning appears if a purchase would encumber your character.
* **Recent Buyback:** Items sold from **My Inventory** during the current session appear under **Recent Buyback** so players can recover accidental sales at the exact sold price.

## Configuration (GM)

Click **Config** (⚙️) in the store header to configure the store across six tabs:

### 1. General

* **Group / Party Actor:** Select a D&D 5e **Group** actor to enable shared party funds, currency transfers, split payments, Party Inventory selling, Limited Stock, Randomizer, and Price Negotiations.
* **D&D 5e Ruleset:** Auto-detected from the world's D&D 5e Rules Version (`2024 (Modern)` uses `dnd5e.equipment24`; `2014 (Legacy)` uses `dnd5e.items` and `dnd5e.tradegoods`).
* **Currency Mode:**
  * **All Currencies (`pp, gp, ep, sp, cp`):** Full 5-denomination wallet math with dynamic `CONFIG.DND5E.currencies` rates and localized abbreviation input parsing. Spends `gp`/`sp`/`cp` first and preserves `pp` and `ep` unless needed. Toggle **Include Electrum (`ep`)** to choose whether `ep` is used for change/payouts.
  * **Single Currency Only:** Restricts display, deductions, and payouts to one chosen denomination (default `gp`).
  * **Disabled (Free / Manual):** Disables automatic wallet checks and coin deductions.
* **DMG Rarity Fallback Prices:** Assigns suggested DMG prices to magic items with no native `system.price` (`Common` 100 gp, `Uncommon` 400 gp, `Rare` 4,000 gp, `Very Rare` 40,000 gp, `Legendary` 200,000 gp — halved for consumables).
* **Stack Purchased Items:** Merges purchased consumables, loot, and ammo into existing unequipped stacks.
* **Merchant Gold Reserve:** Optionally limits how much currency the merchant has available to buy items from players. Purchases add to the reserve; player sales deduct from it.
* **Epic Items & Price Modifiers:** Customize Epic highlights and adjust **Global Price Multiplier** (50%–300%), **Sale Discount** (0%–100%), and **Sell Ratio** (0%–100%).

### 2. Categories & 3. Rarities

Toggle visibility for **Weapons**, **Armor & Shields**, **Consumables**, **Gear & Tools**, **Magic & Loot**, and the **Custom Tab**, and filter each category across all 7 rarities (**Mundane**, **Common**, **Uncommon**, **Rare**, **Very Rare**, **Legendary**, **Artifact**).

### 4. Custom Compendiums

* **Use Default Compendiums:** Turn built-in D&D 5e compendiums on or off.
* **Custom Tab Configuration:** Feed a dedicated tab from one or more Item compendiums (linked to the bundled **General Items** pack by default — featuring mounts, kits, lodging, tavern drinks, lifestyle expenses, hirelings, and spellcasting services).
* **Merged Compendiums:** Merge external compendiums directly into standard store tabs.

### 5. Vendor

* Configure **Store Name**, **Vendor Name**, **Vendor Description**, **Vendor Image**, and **Linked NPC Actor** (adds a Token HUD button for that merchant).
* Set per-character **Relationships** (*Hostile* → *Allied*) and optional **Charisma Modifier** or **Persuasion Skill** price adjustments (safely clamped so extreme bonuses cannot make items free).

### 6. Stock Management

Requires a **Group / Party Actor**:

* **Enable Price Negotiations:** Real-time player-to-GM bargaining on buy and sell items, with in-window **Persuasion**, **Deception**, and **Intimidation** skill checks visible to both player and GM.
* **Enable Limited Stock System:** Per-profile stock tracking across all 5 categories × 7 rarities, with **Apply Defaults**, **Restock All**, and `Store.Restock()` macro support.

## Profiles, Starter Presets & Import / Export

Choose from built-in starter presets (**Default**, **Blacksmith**, **Apothecary**, **General Store**, **Tavern & Inn**, **Arcane Emporium**) or save custom profiles from the header bar. Export and import configurations as JSON via Foundry's Module Settings.

## Store Randomizer & Item Tagger

* **Store Randomizer (dice button):** Roll dynamic visibility, limited stock quantities, sales, and market price volatility per category while respecting locked items.
* **Item Tagger (Token Controls or `Store.EditTags()`):** Drag an Item or Folder to inspect current prices/rarities and batch-edit native `system.price`, `system.rarities`, and `flags.dnd5e-store.header` (automatically blocks writes to locked compendiums).
