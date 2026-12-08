# Mini Store – E-Commerce Web App
Node.js + Express + PostgreSQL, JWT auth, vanilla JS frontend.

## Run
1. Install Node.js and PostgreSQL; create a database: `createdb store`
2. `cp .env.example .env` and edit DATABASE_URL
3. `npm install`
4. `npm start` → open http://localhost:3000

Tables are created automatically on first start.
Default admin: **admin@store.com / admin123** (change after first login). New signups get role `user`.

## Features
- Product catalog, cart (kept in browser), checkout (transaction + stock check)
- Register/login with hashed passwords (bcrypt) and JWT; roles: Admin / User
- Admin: add/delete products, edit stock, view all orders, update order status
- User: view own orders and status

## API
POST /api/auth/register, /api/auth/login
GET /api/products | POST, PUT /:id, DELETE /:id (admin)
POST /api/orders | GET /api/orders | PUT /api/orders/:id/status (admin)
