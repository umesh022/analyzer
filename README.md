# 🍞 Bakery Factory Management System

A full-stack web application for retail bakery factory owners to track expenses, calculate profit/loss, analyse product performance, and get price recommendations.

## Features

| Module | Description |
|--------|-------------|
| **Dashboard** | KPI cards, 6 charts, product cards, inventory alerts |
| **Products** | Manage Bread, Bun, Biscuit, Pav with pricing |
| **Ingredients** | Stock tracking, purchases, supplier records |
| **Production** | Batch recording, auto cost calculation from recipe |
| **Sales** | Daily sales recording, revenue tracking |
| **Returns** | Product return handling, refund deduction |
| **Inventory** | Visual stock levels, reorder alerts |
| **Expenses** | Fixed + variable, auto daily labour entries |
| **Profit & Loss** | Daily / Monthly / Yearly P&L |
| **Reports** | Export PDF + Excel |
| **Seasonal** | Labour cost distribution across 5 active months |
| **Price Panel** | AI-based price recommendations |
| **Settings** | Theme, password, seasonal month config |

## Tech Stack

- **Frontend**: React 18 + Vite + Recharts
- **Backend**: Node.js + Express
- **Database**: PostgreSQL
- **Auth**: JWT (role-based: owner / manager)

## Quick Start

### 1. Database Setup
```sql
-- Create database
CREATE DATABASE bakery_factory;

-- Run schema
\i database/schema.sql

-- Load seed data (demo products, ingredients, recipes)
\i database/seed.sql
```

### 2. Backend
```bash
cd server
cp .env.example .env
# Edit .env — set DB credentials and JWT_SECRET
npm install
npm run dev
```

### 3. Frontend
```bash
cd client
npm install
npm run dev
```

Open **http://localhost:3000**

**Default login:** `owner@bakery.com` / `admin123`

## Key Business Logic

### Labour Cost
- ₹7,000/day × 365 = **₹25,55,000/year**
- Paid all 12 months regardless of production
- Allocated only across **active production months** (default: 5)
- Monthly burden = Annual cost ÷ Active months = **₹5,11,000/active month**

### Price Recommendation Formula
```
Recommended Price = Unit Cost × (1 + Target Margin %)
Example: Cost ₹25 × 1.20 = ₹30 (at 20% margin)
```

### Profit Indicators
- 🟢 **Green** — Margin ≥ Target
- 🟡 **Yellow** — Margin below target
- 🔴 **Red** — Margin negative (loss)

## Project Structure
```
bakery_factory/
├── server/
│   ├── src/
│   │   ├── controllers/    # Business logic
│   │   ├── routes/         # API endpoints
│   │   ├── middleware/      # JWT auth
│   │   ├── db.js           # PostgreSQL pool
│   │   └── index.js        # Express app
│   └── package.json
├── client/
│   ├── src/
│   │   ├── pages/          # All 13 pages
│   │   ├── components/     # Sidebar, Header
│   │   ├── context/        # Auth, Theme
│   │   └── utils/          # API client, formatters
│   └── package.json
├── database/
│   ├── schema.sql          # Full PostgreSQL schema
│   └── seed.sql            # Demo data
└── README.md
```
