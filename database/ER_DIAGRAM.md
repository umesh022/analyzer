# Bakery Factory — Entity Relationship Diagram

## Diagram

```
┌─────────────┐        ┌─────────────────┐
│    roles    │◄───┐   │     users       │
│─────────────│    └───│─────────────────│
│ id (PK)     │        │ id (PK)         │
│ name UNIQUE │        │ name            │
│ permissions │        │ email UNIQUE    │
│ is_active   │        │ password        │
│ created_at  │        │ role VARCHAR    │◄── legacy (kept)
│ updated_at  │        │ role_id (FK)    │───► roles.id
└─────────────┘        │ is_active       │
                       │ created_at      │
                       │ updated_at      │
                       └────────┬────────┘
                                │ created_by (FK on most tables)
                                │
         ┌──────────────────────┼──────────────────────────┐
         │                      │                          │
         ▼                      ▼                          ▼
  (expenses.created_by)  (sales.created_by)   (production_batches.created_by)


┌──────────────┐       ┌────────────────────────┐
│  categories  │◄──────│       products          │
│──────────────│       │────────────────────────│
│ id (PK)      │       │ id (PK)                │
│ name         │       │ name UNIQUE            │
│ slug UNIQUE  │       │ description            │
│ parent_id    │──┐    │ selling_price          │
│ description  │  │    │ unit                   │
│ is_active    │  │    │ is_active              │
│ sort_order   │  │    │ target_margin          │
│ created_at   │  │    │ category_id (FK)       │───► categories.id
│ updated_at   │  │    │ created_at             │
└──────────────┘  │    │ updated_at             │
       ▲          │    └───┬────────────────────┘
       │          │        │
       └──────────┘        │  1:N
   (self-reference         │
    parent/child)          ├────────────────────┐
                           │                    │
                           ▼                    ▼
                    ┌──────────────┐    ┌────────────────────┐
                    │   recipes    │    │    inventory       │
                    │──────────────│    │────────────────────│
                    │ id (PK)      │    │ id (PK)            │
                    │ product_id   │    │ product_id UNIQUE  │
                    │   (FK)──►products│ quantity_available  │
                    │ ingredient_id│    │ reorder_level      │
                    │   (FK)       │    │ max_capacity       │
                    │ quantity     │    │ last_stocktake_at  │
                    │ unit         │    │ last_updated_by    │
                    │ UNIQUE       │    │ created_at         │
                    │ (product_id, │    │ updated_at         │
                    │  ingredient) │    └────────────────────┘
                    └──────────────┘             │
                                                 │ 1:N
                                                 ▼
                                      ┌───────────────────────┐
                                      │   inventory_ledger    │
                                      │───────────────────────│
                                      │ id (PK)               │
                                      │ product_id (FK)       │
                                      │ qty_change            │
                                      │ balance_after         │
                                      │ movement_type         │
                                      │ reference_id          │
                                      │ reference_table       │
                                      │ created_by (FK)       │
                                      │ created_at            │
                                      └───────────────────────┘


┌──────────────────┐    ┌───────────────────────────┐
│   ingredients    │◄───│   ingredient_purchases    │
│──────────────────│    │───────────────────────────│
│ id (PK)          │    │ id (PK)                   │
│ name UNIQUE      │    │ ingredient_id (FK)         │
│ unit             │    │ supplier_id (FK)           │───► suppliers.id
│ current_stock    │    │ supplier_name VARCHAR       │◄── legacy (kept)
│ reorder_level    │    │ purchase_date              │
│ created_at       │    │ quantity                   │
│ updated_at       │    │ unit                       │
└────────┬─────────┘    │ rate_per_unit              │
         │              │ total_cost (GENERATED)     │
         │              │ invoice_no                 │
         │  referenced  │ created_at                 │
         │  by recipes  └───────────────────────────┘
         │  and batches
         │                        ┌─────────────────┐
         │                        │    suppliers    │
         │                        │─────────────────│
         └──────────── FK ────────│ id (PK)         │
                                  │ name            │
                                  │ code UNIQUE     │
                                  │ contact_person  │
                                  │ phone / email   │
                                  │ address / city  │
                                  │ gst_number      │
                                  │ payment_terms   │
                                  │ is_active       │
                                  │ created_at      │
                                  │ updated_at      │
                                  └─────────────────┘


┌────────────────────────────┐
│     production_batches     │
│────────────────────────────│
│ id (PK)                    │
│ product_id (FK)            │───► products.id
│ production_date            │
│ quantity_produced          │
│ ingredient_cost            │
│ labour_cost                │
│ total_cost                 │
│ cost_per_unit              │
│ notes                      │
│ created_by (FK)            │───► users.id
│ created_at                 │
│ updated_at                 │◄── trigger auto-update
└────────────┬───────────────┘
             │ 1:N
             ▼
┌────────────────────────────────┐
│  production_ingredient_usage   │
│────────────────────────────────│
│ id (PK)                        │
│ batch_id (FK)                  │───► production_batches.id (CASCADE)
│ ingredient_id (FK)             │───► ingredients.id
│ quantity_used                  │
│ unit                           │
│ cost_at_time                   │
└────────────────────────────────┘


┌────────────────────┐       ┌─────────────────────────┐
│       sales        │◄──────│    product_returns      │
│────────────────────│       │─────────────────────────│
│ id (PK)            │       │ id (PK)                 │
│ sale_date          │       │ return_date             │
│ product_id (FK)    │       │ sale_id (FK)            │───► sales.id
│ quantity_sold      │       │ product_id (FK)         │───► products.id
│ selling_price      │       │ quantity_returned        │
│ revenue (GENERATED)│       │ selling_price           │
│ customer_name      │       │ refund_amount(GENERATED)│
│ invoice_no         │       │ reason                  │
│ created_by (FK)    │       │ created_by (FK)         │
│ created_at         │       │ created_at              │
└────────────────────┘       └─────────────────────────┘


┌────────────────────────────────┐
│            orders              │
│────────────────────────────────│
│ id (PK)                        │
│ order_number UNIQUE            │◄── auto-generated by trigger
│ order_date                     │
│ delivery_date                  │
│ customer_name                  │
│ customer_phone / email         │
│ status (enum)                  │
│ subtotal                       │◄── synced by trigger from order_items
│ discount_pct / discount_amt    │
│ tax_pct / tax_amt (GENERATED)  │
│ total_amount (GENERATED)       │
│ payment_status (enum)          │
│ payment_method                 │
│ created_by (FK)                │───► users.id
│ created_at                     │
│ updated_at                     │
└────────────┬───────────────────┘
             │ 1:N
             ▼
┌────────────────────────────────┐
│          order_items           │
│────────────────────────────────│
│ id (PK)                        │
│ order_id (FK)                  │───► orders.id (CASCADE)
│ product_id (FK)                │───► products.id
│ quantity                       │
│ unit_price                     │
│ line_total (GENERATED)         │
│ qty_dispatched                 │
│ UNIQUE (order_id, product_id)  │
│ created_at                     │
│ updated_at                     │
└────────────────────────────────┘


┌────────────────────────────────┐
│        expense_categories      │
│────────────────────────────────│
│ id (PK)                        │
│ name UNIQUE                    │
│ type (fixed | variable)        │
│ description                    │
└────────────────┬───────────────┘
                 │ 1:N
                 ▼
┌────────────────────────────────┐
│           expenses             │
│────────────────────────────────│
│ id (PK)                        │
│ expense_date                   │
│ category_id (FK)               │
│ amount                         │
│ description                    │
│ is_auto (labour auto-entries)  │
│ created_by (FK)                │
│ created_at                     │
└────────────────────────────────┘


┌────────────────────────────────┐  ┌───────────────────────────────────┐
│         labour_config          │  │         seasonal_months           │
│────────────────────────────────│  │───────────────────────────────────│
│ id (PK)                        │  │ id (PK)                           │
│ daily_rate                     │  │ year                              │
│ effective_from UNIQUE          │  │ month (1-12)                      │
│ effective_to                   │  │ is_active                         │
│ notes                          │  │ UNIQUE (year, month)              │
│ created_at                     │  └───────────────────────────────────┘
└────────────────────────────────┘
```

## Table Relationship Matrix

| Table | References | Referenced By |
|-------|-----------|---------------|
| `roles` | — | `users.role_id` |
| `users` | `roles` | `sales`, `expenses`, `production_batches`, `product_returns`, `orders`, `inventory` |
| `categories` | `categories` (self) | `products.category_id` |
| `products` | `categories` | `recipes`, `production_batches`, `sales`, `product_returns`, `inventory`, `order_items` |
| `ingredients` | — | `recipes`, `ingredient_purchases`, `production_ingredient_usage` |
| `suppliers` | — | `ingredient_purchases.supplier_id` |
| `recipes` | `products`, `ingredients` | — |
| `ingredient_purchases` | `ingredients`, `suppliers` | — |
| `production_batches` | `products`, `users` | `production_ingredient_usage` |
| `production_ingredient_usage` | `production_batches`, `ingredients` | — |
| `sales` | `products`, `users` | `product_returns` |
| `product_returns` | `sales`, `products`, `users` | — |
| `inventory` | `products`, `users` | `inventory_ledger` |
| `inventory_ledger` | `products`, `users` | — |
| `orders` | `users` | `order_items` |
| `order_items` | `orders`, `products` | — |
| `expense_categories` | — | `expenses` |
| `expenses` | `expense_categories`, `users` | — |
| `labour_config` | — | — |
| `seasonal_months` | — | — |

## Normalisation Level

All tables are in **Third Normal Form (3NF)**:

- **1NF**: All columns are atomic; no repeating groups
- **2NF**: No partial dependencies on a composite key
- **3NF**: No transitive dependencies (e.g., `supplier_name` removed to `suppliers` table)

The only intentional denormalisation:
- `users.role` VARCHAR kept alongside `users.role_id` for backward compatibility with existing Node.js code — both are valid; `role_id` is the canonical FK
- `ingredient_purchases.supplier_name` VARCHAR kept alongside `supplier_id` FK for backward compatibility — `supplier_id` is preferred for new inserts
