# 🛒 D&D 5e: Store

Buying a sword, checking armor AC, or splitting a potion bill mid-session usually means opening a compendium, looking up prices, and subtracting coins from character sheets by hand.

**D&D 5e: Store** opens an interactive shop directly inside **Foundry VTT v14** for the **`dnd5e` 6.x** system. Players browse, sort, and filter items, compare gear side-by-side with what they have equipped, roll haggling checks during real-time negotiations, and buy or sell stacks in a single click — coins leave their sheet (or the party's Group Actor) automatically, and purchased items merge cleanly into existing stacks. The GM retains full control over rulesets, currency modes, rarities, stock, merchant gold reserves, NPC token links, randomizer rolls, and starter merchant profiles.

---

## ✨ Features

### For Players
* **Browse, Sort & Filter:** 5 D&D 5e categories (**Weapons**, **Armor & Shields**, **Consumables**, **Gear & Tools**, **Magic & Loot**), plus any GM-configured **Custom Tab**, **Search All Tabs**, sorting (**Name**, **Price ↑/↓**, **Rarity**), and quick filter toggles (**Affordable**, **Proficient**, **In Stock**, **Favorites**).
* **Flexible Currency Handling:** Works seamlessly in **All Currencies** (`pp/gp/ep/sp/cp` with localized abbreviation parsing & dynamic `CONFIG.DND5E.currencies` rates), **Single Currency Only** (e.g., Gold only), or **Disabled / Manual** mode.
* **Quantity Buy/Sell, Smart Stacking & Buyback:** Buy or sell multiple units at once, automatically stack consumables/loot/ammo into existing inventory stacks, see soft encumbrance warnings, and recover accidental sales via the **Recent Buyback** list.
* **Group / Party Funds & Split Payment:** View both personal wealth and the **Group Actor** balance in the header, transfer coins to/from the party, split purchases, or sell from **Party Inventory** (with Owner permission).
* **Real-Time Negotiation + Skill Checks:** Click the handshake button to propose an offer, roll a **Persuasion**, **Deception**, or **Intimidation** check right inside the negotiation window, receive a GM counter-offer, and settle in real time.
* **D&D 5e Combat & Gear Clarity:** Inline rarity pills, attunement badges, bundle counts (`×20`), charges, proficiency warnings, weapon/armor/consumable/gear summaries, a proficiency-aware best-ability crown (`STR`/`DEX`), and side-by-side comparison tooltips factoring in effective AC (with actor DEX cap), unmet Strength requirements, and proficiency.
* **Unidentified Item Support:** Respects native `dnd5e` `system.identified === false`, masking names and descriptions for players while keeping GM controls intact.
* **Merchant Identity & Standing:** Hover the merchant portrait to view their bio and your character's relationship level (*Hostile* to *Allied*), and click the balance-scale Token HUD icon on linked NPC tokens to open their shop directly.

### For the GM
* **Automatic Ruleset Detection:** Reads `dnd5e.rulesVersion` automatically:
  * **2024 (Modern):** loads `dnd5e.equipment24`
  * **2014 (Legacy):** loads `dnd5e.items` and `dnd5e.tradegoods`
* **Native Pricing + DMG Fallbacks:** Reads native `system.price` and bundle quantities directly, with optional **DMG Rarity Fallback Prices** (halved for consumables) for magic items without a listed price.
* **7 D&D 5e Rarities:** Filter each category independently across **Mundane**, **Common**, **Uncommon**, **Rare**, **Very Rare**, **Legendary**, and **Artifact**.
* **Starter Merchant Presets & Linked NPC Tokens:** Switch instantly between built-in profiles (**Default**, **Blacksmith**, **Apothecary**, **General Store**, **Tavern & Inn**, **Arcane Emporium**), save custom profiles, export/import JSON across worlds, and link any profile to an NPC Actor for one-click Token HUD access.
* **Merchant Gold Reserve:** Optionally cap how much currency the merchant holds to buy player loot (updates automatically on buys and sells).
* **Limited Stock & Store Randomizer:** Track per-profile stock on a Group Actor (serialized via GM query mutex to prevent concurrency races), set category/rarity defaults, lock items, and roll randomized inventories.
* **Merchant Relationships & Charisma/Persuasion:** Configure per-character relationship modifiers plus a safely clamped **Charisma Modifier** or **Persuasion Skill** discount/surcharge.
* **Native Item Tagger:** Drag and drop items or folders (with inline price/rarity previews and locked-pack guards) to batch-edit native `system.price`, `system.rarities`, and custom headers.
* **Bundled Services & Lifestyle Pack:** Includes 41 items in the **General Items** pack covering mounts, kits, gear, lodging, tavern drinks, lifestyle expenses, hirelings, and spellcasting services.
* **Localization & Themes:** Includes English (`en`) and Brazilian Portuguese (`pt-BR`) localization plus Foundry v14 Light & Dark theme support and `prefers-reduced-motion` accessibility.

---

## 💰 Currency Modes

Configured in **Store Config → General** (or Module Settings):

| Mode | Behavior |
| :--- | :--- |
| **All Currencies** *(default)* | Full `pp`, `gp`, `ep`, `sp`, `cp` support. Deducts exact coins when available, preserves `pp` and `ep` unless needed, and returns clean change (`gp`/`sp`/`cp`, or `ep` if **Include Electrum** is enabled). |
| **Single Currency Only** | Pick one denomination (`pp`, `gp`, `ep`, `sp`, or `cp` — e.g. **Gold (gp)**). All prices, discounts, sell values, wealth displays, and sheet updates use only that coin slot. |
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
