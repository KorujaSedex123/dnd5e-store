# 1.0.0

Initial release of **D&D 5e: Store** (`dnd5e-store`), converted exclusively for **Foundry VTT v14** and the **`dnd5e` 6.x** system (verified on `6.1.2`) from `daggerheart-store` (v0.8.0 by Mestre Digital / brunocalado, GNU GPLv3).

- [Added] **Automatic D&D 5e Ruleset Detection**: reads `dnd5e.rulesVersion` to load either the 2024 Modern pack (`dnd5e.equipment24`) or 2014 Legacy packs (`dnd5e.items` + `dnd5e.tradegoods`).
- [Added] **Dual Currency Engine (`scripts/currency.js`)**:
  - **All Currencies (`all`)**: supports `pp`, `gp`, `ep`, `sp`, and `cp` using integer copper math, smart change-making (preserving `pp` and `ep` unless needed), optional Electrum payouts (`includeElectrum`), and compound price inputs (`15 gp`, `1 gp 5 sp`, `5 sp`).
  - **Single Currency Only (`single`)**: configurable coin dropdown (`singleCurrency`, default `gp`) so all store prices, discounts, sell values, wealth reads, and deductions/credits operate strictly on that denomination.
  - **Disabled (`disabled`)**: free/manual mode with no currency checks or deductions.
- [Added] **D&D 5e Categories & Rarities**: 5 standard categories (`Weapons`, `Armor & Shields`, `Consumables`, `Gear & Tools`, `Magic & Loot`) and all 7 rarities (`Mundane`, `Common`, `Uncommon`, `Rare`, `Very Rare`, `Legendary`, `Artifact`).
- [Added] **Native `dnd5e` Item & Actor Integration**:
  - Reads native `system.price`, `system.rarities` (6.x `SetField`), `system.description.value`, and `system.identified === false` masking.
  - Optional DMG rarity fallback prices (`useRarityFallbackPrices`, halved for consumables) for magic items without a listed price.
  - Group Actor (`type: "group"`) integration for shared party funds, party inventory sales, per-profile stock tracking, and real-time GM/player negotiations.
  - Weapon and armor row summaries, best combat ability recommendation crown (`STR` / `DEX`), and side-by-side comparison tooltip (damage, range, versatile, mastery, AC, max Dex, min Strength, stealth disadvantage, properties).
  - Vendor **Charisma Modifier / Persuasion Skill** pricing adjustment (`vendorCharismaEnabled`, `vendorCharismaSource`, `vendorCharismaModifier`).
  - **Token Scene Controls** buttons (`Open Store` and GM `Item Tagger`), plus updated **Item Tagger** writing native `system.price` and `system.rarities`.
  - Converted bundled `general-items`, `macros`, and `journals` compendiums to `dnd5e` 6.1.2 schema.
