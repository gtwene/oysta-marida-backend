# Phase 0 Profile Report (Read-Only)

Generated: 2026-12-19T00:25:05.686Z

## 1. Source File SHA-256 Hashes

| File | SHA-256 |
|---|---|
| `OYSTA Costing Engine.xlsx` | `cea71858f81cc41dd54987400c33bd3046a7d068fb30f66d630255f203620c23` |
| `OYSTA Stock and Purchasing Control.xlsx` | `de5cd57f025f53e61ef09f092d8f8975cd9eae8e5a58819dc45d077635a7aa4d` |
| `Cash Items Stock excel  (1).xlsx` | `131a93275ecf7f4d3ae98e4e3f28cf731735d6fc5f5f9d887f45153f5c3bba95` |
| `Procurement list Comprehensives.xlsx` | `1c83338d7de3c18741b139d52c5c8835d275ae8e27f3ed24f86c6f2b57acc118` |
| `Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf` | `9805b93ca4af8106bfbb989d80c1dcc6c13636033dbcf8a883649293723beeeb` |

## 2. Section 3 & 4 Assertions

| Check | Expected | Actual | Status |
|---|---|---|---|
| OYSTA Costing Engine.xlsx sheet count | 18 | 18 | **PASS** |
| OYSTA Stock and Purchasing Control.xlsx sheet count | 13 | 13 | **PASS** |
| Cash Items Stock excel  (1).xlsx sheet count | 7 | 7 | **PASS** |
| Procurement list Comprehensives.xlsx sheet count | 1 | 1 | **PASS** |
| Ingredients typed rows | 88 | 88 | **PASS** |
| Ingredients unique codes | 88 | 88 | **PASS** |
| Ingredients base unit 'bag' oddity count | 1 | 1 | **PASS** |
| Yield Test typed rows | 6 | 6 | **PASS** |
| Batch Recipes typed rows | 14 | 14 | **PASS** |
| Batch Lines typed rows | 109 | 109 | **PASS** |
| Recipe Lines typed rows | 208 | 208 | **PASS** |
| Menu Costing typed rows | 51 | 51 | **PASS** |
| Magajia Packs component lines | 18 | 18 | **PASS** |
| Pot Control typed rows | 9 | 9 | **PASS** |
| Drinks - Bottled typed rows | 8 | 8 | **PASS** |
| Drinks - Wine typed rows | 4 | 4 | **PASS** |
| Drinks - Spirits typed rows | 7 | 7 | **PASS** |
| Planner typed rows | 51 | 51 | **PASS** |
| Stock Items typed rows | 96 | 96 | **PASS** |
| GRN typed rows | 71 | 71 | **PASS** |
| Issues typed rows (incl 2 invalid) | 991 | 991 | **PASS** |
| Wastage typed rows | 6 | 6 | **PASS** |
| Stock Count typed rows | 121 | 121 | **PASS** |
| Stockout Log typed rows | 22 | 22 | **PASS** |
| Cash Items: General Items | 75 | 75 | **PASS** |
| Cash Items: Proteins | 21 | 21 | **PASS** |
| Cash Items: Disposables | 23 | 23 | **PASS** |
| Cash Items: Breakfast Items | 8 | 8 | **PASS** |
| Cash Items: Detergents | 15 | 15 | **PASS** |
| Cash Items: Drinks | 70 | 70 | **PASS** |

## 3. Notable Findings
- `RICE-LG` price check: Costing Engine value = `650`, Stock Items value = `580`
- `Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf`: SHA-256 recorded (`9805b93ca4af...`). Ready for dual extraction in Phase 5.

## 4. Workbook Sheet Profiles

### OYSTA Costing Engine.xlsx
| Sheet | Header Row | Columns (sample) | Non-empty Rows |
|---|---:|---|---:|
| Guide | 1 | OYSTA-Marida Recipe & Menu Costing Engine (v1, Dec 2026) | 30 |
| Settings | 3 | Unit code, Business unit, Pricing method, Target food cost %, Min cash margin per portion (GHS), Packaging rule, Packaging cost per pack (GHS), Description, ... | 38 |
| Ingredients | 4 | Code, Item, Category, Purchase unit, Pack size (base units), Base unit, Purchase price (GHS), Usable yield %, ... | 88 |
| Yield Test | 5 | Date, Item code, Item, As-purchased weight (kg), Trim/peel/bone loss (kg), Cooking loss (kg), Usable weight (kg), Yield %, ... | 6 |
| Batch Recipes | 4 | Batch code, Batch name, Batch yield, Yield unit, Raw ingredient cost (GHS), Raw cost per unit, Cost of batches used inside (GHS), Total batch cost (GHS), ... | 14 |
| Batch Lines | 4 | Batch code, Batch name, Ingredient code, Ingredient, Qty (usable base units), Unit, Raw cost per unit, Batch-ingredient cost per unit, ... | 109 |
| Recipe Lines | 4 | Dish code, Dish, Ingredient / batch code, Ingredient, Qty per portion (base units), Unit, Cost per unit (GHS), Line cost (GHS), ... | 208 |
| Menu Costing | 4 | Code, Unit, Item, Category, Selling price (GHS), Ingredient cost (GHS), Packaging (GHS), Total cost (GHS), ... | 51 |
| Magajia Packs | 5 | Pack name, Component code, Component, Qty (scoops), Price each (GHS), Cost each (GHS), Line price (GHS), Line cost (GHS), ... | 18 |
| Pot Control | 5 | Date, Unit, Batch code, Batch, Batches cooked, Batch yield, Portion size (base units), Expected portions, ... | 9 |
| Drinks - Bottled | 5 | Unit, Item, Case size, Case cost (GHS), Cost per bottle (GHS), Breakage allowance, True cost per bottle (GHS), Selling price (GHS), ... | 8 |
| Drinks - Wine | 5 | Item, Bottle size (ml), Bottle cost (GHS), Bottle price (GHS), Bottle cost %, Bottle GP (GHS), Glass pour (ml), Glasses per bottle, ... | 4 |
| Drinks - Spirits | 5 | Item, Bottle size (ml), Bottle cost (GHS), Shot pour (ml), Shots per bottle, Cost per shot (GHS), Shot price (GHS), Shot cost %, ... | 7 |
| Catering Quote | 9 | Dish code, Item, Portions per head, Cost per portion (GHS), Cost per head (GHS), Standard price per portion (GHS), Menu value per head (GHS) | 22 |
| Cabins Amenities | 1 | Premier Cabins: amenities and breakfast cost per occupied room-night | 23 |
| Menu Engineering | 5 | Code, Unit, Item, Category, Units sold, Price (GHS), Cost (GHS), Margin per unit (GHS), ... | 45 |
| Planner | 6 | Code, Unit, Item, Avg daily portions, Extra portions (events, promotions), Planned portions for period | 51 |
| Ingredient Needs | 5 | Code, Item, Base unit, Used directly in dishes, Used inside batches, Packaging, Cabins amenities, Total usable need, ... | 1 |

### OYSTA Stock and Purchasing Control.xlsx
| Sheet | Header Row | Columns (sample) | Non-empty Rows |
|---|---:|---|---:|
| Guide | 1 | OYSTA-Marida Stock & Purchasing Control (v1, Dec 2026) | 24 |
| Settings | 1 | Settings | 20 |
| Stock Items | 5 | Code, Item, Category, Stock unit, Purchase unit, Stock units per purchase unit, Purchase price (GHS), Cost per stock unit (GHS), ... | 96 |
| Order Sheet | 5 | Code, Item, Main supplier, Stock on hand, Reorder point, Max / par, Planned need (from Costing planner), Safety stock, ... | 9 |
| Planner Import | 1 | Planner import: paste from the Costing Engine | 90 |
| GRN | 5 | Date, GRN / ref no., Supplier, Code, Item, Purchase unit, Qty ordered (purchase units), Qty received (purchase units), ... | 71 |
| Issues | 5 | Date, Code, Item, Issued to (unit), Qty (stock units), Stock unit, Cost per stock unit (GHS), Value (GHS), ... | 991 |
| Wastage | 5 | Date, Code, Item, Qty (stock units), Stock unit, Value (GHS), Unit, Reason, ... | 6 |
| Stock Count | 5 | Count date, Code, Item, Expected (per records), Counted, Variance (qty), Variance value (GHS), Variance %, ... | 121 |
| Daily Check | 3 | Date, Tue Dec 08 2026 00:00:00 GMT+0000 (Greenwich Mean Time), Checked by, Storekeeper | 26 |
| Stockout Log | 5 | Date, Unit, Menu item unavailable, Missing ingredient code, Missing ingredient, Reason, Hours unavailable, Est. portions lost, ... | 22 |
| Stockout Analysis | 6 | Not reordered in time, 5, 43, 4695, 0.1615344916566317, Stock Items status + Order Sheet; daily check | 12 |
| Unit GP Summary | 5 | Unit code, Unit, Sales, excl. taxes (GHS), Stock issued at cost (GHS), Wastage at cost (GHS), Actual cost of sales (GHS), Gross profit (GHS), GP %, ... | 15 |

### Cash Items Stock excel  (1).xlsx
| Sheet | Header Row | Columns (sample) | Non-empty Rows |
|---|---:|---|---:|
| Cash Items Register | 1 | CASH ITEMS & STOCK ISSUANCE REGISTER, CASH ITEMS & STOCK ISSUANCE REGISTER, CASH ITEMS & STOCK ISSUANCE REGISTER, CASH ITEMS & STOCK ISSUANCE REGISTER | 8 |
| General Items | 1 | GENERAL ITEMS REGISTER, GENERAL ITEMS REGISTER, GENERAL ITEMS REGISTER, GENERAL ITEMS REGISTER | 77 |
| Proteins | 4 | Protein Item, Pack / Measure, Price (GH₵), Issued | 21 |
| Disposables | 4 | Disposable Item, Pack / Measure, Price (GH₵), Issued | 23 |
| Breakfast Items | 1 | BREAKFAST ITEMS REGISTER, BREAKFAST ITEMS REGISTER, BREAKFAST ITEMS REGISTER | 10 |
| Detergents | 4 | Cleaning Item, Pack / Measure, Price (GH₵) | 15 |
| Drinks | 4 | Drink Item, Pack / Measure, Price (GH₵), Issued | 70 |

### Procurement list Comprehensives.xlsx
| Sheet | Header Row | Columns (sample) | Non-empty Rows |
|---|---:|---|---:|
| Sheet1 | 1 | Item, SKU Measure, Price GHS, Measure Issued to Kitchen, Comment, Supplier, PROTIENS, MEASURE, ... | 63 |
