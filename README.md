# 🛒 D&D 5e: Store

Buying a sword, checking armor AC, or splitting a potion bill mid-session usually means opening a compendium, looking up prices, and subtracting coins from character sheets by hand.

**D&D 5e: Store** opens an interactive shop directly inside **Foundry VTT v14** for the **`dnd5e` 6.x** system. Players browse items, compare gear side-by-side with what they have equipped, negotiate prices in real time, and click **Buy** — coins leave their sheet (or the party's Group Actor) automatically, and the item goes straight into their inventory. The GM retains full control over rulesets, currency behavior, rarities, stock, randomizer rolls, and merchant profiles.

---

## ✨ Features

### For Players
* **Browse & Filter:** 5 D&D 5e categories (**Weapons**, **Armor & Shields**, **Consumables**, **Gear & Tools**, **Magic & Loot**), plus any GM-configured **Custom Tab**, search bar, and personal **Favorites** bookmarks. Click any item's icon to open its sheet.
* **Flexible Currency Handling:** Works seamlessly in **All Currencies** (`pp/gp/ep/sp/cp`), **Single Currency Only** (e.g., Gold only), or **Disabled / Manual** mode.
* **Group / Party Funds & Split Payment:** View both personal wealth and the **Group Actor** balance in the header, transfer coins to/from the party, or split a purchase between your character and party funds.
* **Sell Personal & Party Inventory:** Sell items one unit at a time from stacks in **My Inventory** or (with Owner permission on the Group Actor) **Party Inventory**. Unpriced items are grouped under *Other Items — Negotiation Only*.
* **Real-Time Price Negotiation:** Click the handshake button to propose an offer, receive a GM counter-offer, and settle in real time.
* **Weapon & Armor Comparison:** View compact summaries inline (weapon type, range, damage, mastery; armor type, AC, stealth disadvantage), a gold crown marking weapons matching your best combat ability (`STR`/`DEX`), and a side-by-side comparison tooltip against equipped gear.
* **Unidentified Item Support:** Respects native `dnd5e` `system.identified === false`, masking names and descriptions for players while keeping GM controls intact.
* **Merchant Identity & Standing:** Hover the merchant portrait to view their bio and your character's relationship level (*Hostile* to *Allied*).

### For the GM
* **Automatic Ruleset Detection:** Reads `dnd5e.rulesVersion` automatically:
  * **2024 (Modern):** loads `dnd5e.equipment24`
  * **2014 (Legacy):** loads `dnd5e.items` and `dnd5e.tradegoods`
* **Native Pricing + DMG Fallbacks:** Reads native `system.price` directly, with optional **DMG Rarity Fallback Prices** (halved for consumables) for magic items that have no listed price.
* **7 D&D 5e Rarities:** Filter each category independently across **Mundane**, **Common**, **Uncommon**, **Rare**, **Very Rare**, **Legendary**, and **Artifact**.
* **Full Price & Visibility Control:** Global price multiplier (`50%`–`300%`), sale discounts, sell ratio, per-item inline price overrides (accepting `15 gp`, `1 gp 5 sp`, `5 sp`, or plain numbers), item hiding, buy/sell locks, and **Epic** item visual highlights.
* **Limited Stock & Store Randomizer:** Track item stock per profile on a Group Actor, set category/rarity stock defaults, lock must-have items, and roll randomized merchant inventories with quantity, sale, and price variance ranges.
* **Merchant Relationships & Charisma/Persuasion:** Configure per-character price modifiers by relationship level plus an optional **Charisma Modifier** or **Persuasion Skill** discount/surcharge.
* **Native Item Tagger:** Drag and drop individual items or whole folders to batch-edit native `system.price`, `system.rarities`, and custom section headers.
* **Profiles, Import/Export & Custom Packs:** Save and switch merchant profiles (e.g., *Village General Store*, *Waterdeep Blacksmith*), share JSON exports across worlds, merge homebrew compendiums, or use the bundled **General Items** pack (mounts, services, lodging, kits, and gear).
* **Easy Access:** Open from **Token Scene Controls** (`Open Store` / `Item Tagger`) or macros (`Store.Open()`, `Store.Show()`).

---

## 💰 Currency Modes

Configured in **Store Config → General** (or Module Settings):

| Mode | Behavior |
| :--- | :--- |
| **All Currencies** *(default)* | Full `pp`, `gp`, `ep`, `sp`, `cp` support. Deducts exact coins when available, preserves `pp` and `ep` unless needed, and returns clean change (`gp`/`sp`/`cp`, or `ep` if **Include Electrum** is enabled). |
| **Single Currency Only** | Pick one denomination (`pp`, `gp`, `ep`, `sp`, or `cp` — e.g. **Gold (gp)**) from the dropdown. All prices, discounts, sell values, wealth displays, and sheet updates use only that coin slot. |
| **Disabled (Free / Manual)** | No currency checks, deductions, or credits are performed; players manage coin changes manually. |

---

## 📦 Installation

Install from Foundry VTT's **Add-on Modules** installer using the manifest URL:

```text
https://github.com/KorujaSedex123/dnd5e-store/releases/latest/download/module.json
```

### Requirements
* **Foundry VTT:** v14
* **Game System:** `dnd5e` `6.0.0+` (verified on `6.1.2`)

---

## 🛠️ Development & Building Compendium Packs

Source compendium data lives as JSON files under `packs/_source/`. Compiled LevelDB packs in `packs/` are generated via `@foundryvtt/foundryvtt-cli` and excluded from Git:

```bash
npm ci
npm run pack     # Compiles packs/_source/* -> packs/*
npm run unpack   # Extracts packs/* -> packs/_source/*
```

On Windows PowerShell (if script execution policy blocks `npm.ps1`), use `npm.cmd ci` and `npm.cmd run pack`.

---

## 📖 Documentation

* **GM & Player Guide:** [docs/WIKI.md](docs/WIKI.md)
* **Macro & Hook API:** [docs/API.md](docs/API.md)

---

## ⚖️ Credits & License

* **Code License:** [GNU GPLv3](LICENSE)
* **Origin & Attribution:** Derived from [daggerheart-store](https://github.com/brunocalado/daggerheart-store) (v0.8.0) by **Mestre Digital** (`brunocalado`), licensed under GNU GPLv3, converted and adapted for D&D 5e (`dnd5e` 6.x / Foundry VTT v14).
* **Audio (`assets/audio/epic.mp3`, `assets/audio/coins.mp3`):** [Zapsplat](https://www.zapsplat.com), used in accordance with the Zapsplat Standard License.

**Disclaimer:** This module is an independent community creation and is not affiliated with or endorsed by Wizards of the Coast.
