# 📖 D&D 5e: Store Full Guide

Detailed setup and configuration guide for GMs and players using **D&D 5e: Store** (`dnd5e-store`) on Foundry VTT v14 with `dnd5e` 6.0+. For a quick overview, see the [README](../README.md).

## Linking player characters

To buy and sell in the store, each player must have a linked Actor of type *character* assigned in Foundry VTT:

1. Right-click the player's name in the **Player List** (bottom-left corner).
2. Select **User Configuration**.
3. Locate the **Player Character** field and choose the character the user owns.
4. Ensure the user has **Owner** permission on that Actor.

When configured correctly, the Player List shows the player and character name (e.g., *Player2 [Elara]*). Players without a linked character see a red warning banner and cannot make purchases.

## Opening the store

* **Scene Controls:** Open the **Token Controls** toolbar on the left and click **D&D 5e: Open Store** (balance scale icon). GMs also have a **Store: Item Tagger** button underneath it.
* **Macro:** Any user can run:

```js
Store.Open();
```

* **Sharing (GM):** In the store header, click **Show to Everyone** (globe icon) or **Show to Player** (user icon), or run `Store.Show()` from a macro.

## Configuration (GM)

Click **Config** (⚙️) in the store header to configure the store across six tabs:

### 1. General

* **Group / Party Actor:** Select a D&D 5e **Group** actor to enable shared party funds, currency transfers, split payments, Party Inventory selling, Limited Stock, Randomizer, and Price Negotiations.
* **D&D 5e Ruleset:** Automatically detected from the world's D&D 5e Rules Version setting:
  * **2024 (Modern):** Uses `dnd5e.equipment24`.
  * **2014 (Legacy):** Uses `dnd5e.items` and `dnd5e.tradegoods`.
* **Currency Mode:**
  * **All Currencies (`pp, gp, ep, sp, cp`):** Full 5-denomination D&D wallet math. Smart deduction spends `gp`/`sp`/`cp` first and preserves `pp` and `ep` unless needed to cover the price. Toggle **Include Electrum (`ep`)** to choose whether `ep` is used when making change or paying out sales.
  * **Single Currency Only:** Restricts display, deductions, and payouts to one chosen denomination (default `gp`).
  * **Disabled (Free / Manual):** Disables automatic wallet checks and coin deductions so the GM can handle currency manually.
* **DMG Rarity Fallback Prices:** When enabled, magic items with no native `system.price` receive suggested DMG prices (`Common` 100 gp, `Uncommon` 400 gp, `Rare` 4,000 gp, `Very Rare` 40,000 gp, `Legendary` 200,000 gp — halved for consumables).
* **Epic Items:** Customize the badge label, icon, color, and animation effect for highlighted items.
* **Price Modifiers:** Configure **Global Price Multiplier** (50%–300%), **Sale Discount** (0%–100%), and **Sell Ratio** (0%–100%).

### 2. Categories

Toggle visibility for **Weapons**, **Armor & Shields**, **Consumables**, **Gear & Tools**, **Magic & Loot**, and the **Custom Tab**.

### 3. Rarities

Toggle which D&D 5e rarities appear in each category across all 7 levels: **Mundane (M)**, **Common (C)**, **Uncommon (U)**, **Rare (R)**, **Very Rare (VR)**, **Legendary (L)**, and **Artifact (A)**. Use row and column checkboxes for bulk toggling.

### 4. Custom Compendiums

* **Use Default Compendiums:** Turn built-in D&D 5e compendiums on or off.
* **Custom Tab Configuration:** Create a dedicated tab (e.g., *General*, *Mounts & Services*, *Blacksmith*) fed by one or more Item compendiums, optionally grouped by rarity. The module's bundled **General Items** pack is connected here by default.
* **Merged Compendiums:** Merge items from external compendiums directly into standard store categories.

### 5. Vendor

* Set **Store Name**, optional **Vendor Name**, **Vendor Description**, and square **Vendor Image**.
* Configure price modifiers (%) for each **Relationship** level (*Hostile*, *Distrustful*, *Neutral*, *Friendly*, *Allied*) and assign each linked player character's relationship.
* **Charisma / Persuasion Modifier:** Optionally apply a per-point discount/surcharge based on either each character's **Charisma Modifier** (`system.abilities.cha.mod`) or **Persuasion Skill** total (`system.skills.per.total`).

### 6. Stock Management

Requires a **Group / Party Actor** configured in General:

* **Enable Price Negotiations:** Adds real-time player-to-GM bargaining on buy and sell items (including unpriced inventory items). Offers accept multi-coin inputs like `15 gp 5 sp` or bare numbers in the active currency.
* **Enable Limited Stock System:** Tracks quantities per profile. Set defaults across all 5 categories × 7 rarities, then click **Apply Defaults** or **Restock All**.

## Profiles & Import / Export

Save complete store setups (prices, hidden items, rarities, stock, randomizer parameters, vendor identity, relationships, currency mode, and compendiums) as named **Profiles** from the header bar. Use **Import / Export** in Foundry's Module Settings to back up or transfer profiles between worlds.

## Store Randomizer

Open the **Store Randomizer** (dice button) to roll dynamic shop stock per category:

* **Items Min / Max:** Number of unlocked items kept visible.
* **Qty Min / Max:** Random stock quantity per visible item (`0` disables stock changes).
* **Sale Min / Max:** Number of visible items marked On Sale.
* **Price -% / +%:** Random market price fluctuation bounds.

Locked items are never touched by the Randomizer.

## Item Tagger

Open **Item Tagger** from Token Controls or `Store.EditTags()` and drag an Item or Folder onto the drop zone to batch-edit:

* **Price & Denomination:** Writes directly to native `system.price.value` and `system.price.denomination`.
* **Rarity:** Writes directly to native `system.rarities`.
* **Header:** Writes `flags.dnd5e-store.header` to group items under custom section headings.
