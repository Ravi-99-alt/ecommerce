require('dotenv').config();
const fs = require('fs');
const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const SECRET = process.env.JWT_SECRET || 'dev_secret';
app.use(express.json());
app.use(express.static('public'));

const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Server error' }); });
const token = u => jwt.sign({ id: u.id, role: u.role, name: u.name }, SECRET, { expiresIn: '1d' });

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  try { req.user = jwt.verify(h.replace('Bearer ', ''), SECRET); next(); }
  catch { res.status(401).json({ error: 'Login required' }); }
}
const admin = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admin only' });

// ---------- Auth ----------
app.post('/api/auth/register', wrap(async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) return res.status(400).json({ error: 'All fields required' });
  const hash = await bcrypt.hash(password, 10);
  try {
    const r = await pool.query('INSERT INTO users(name,email,password) VALUES($1,$2,$3) RETURNING id,name,role', [name, email, hash]);
    res.json({ token: token(r.rows[0]), user: r.rows[0] });
  } catch { res.status(400).json({ error: 'Email already registered' }); }
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const { email, password } = req.body;
  const r = await pool.query('SELECT * FROM users WHERE email=$1', [email]);
  const u = r.rows[0];
  if (!u || !(await bcrypt.compare(password, u.password))) return res.status(401).json({ error: 'Invalid credentials' });
  res.json({ token: token(u), user: { id: u.id, name: u.name, role: u.role } });
}));

// ---------- Products ----------
app.get('/api/products', wrap(async (req, res) => {
  const r = await pool.query('SELECT * FROM products ORDER BY id DESC');
  res.json(r.rows);
}));
app.post('/api/products', auth, admin, wrap(async (req, res) => {
  const { name, description, price, stock } = req.body;
  const r = await pool.query('INSERT INTO products(name,description,price,stock) VALUES($1,$2,$3,$4) RETURNING *', [name, description || '', price, stock || 0]);
  res.json(r.rows[0]);
}));
app.put('/api/products/:id', auth, admin, wrap(async (req, res) => {
  const { name, description, price, stock } = req.body;
  const r = await pool.query('UPDATE products SET name=$1,description=$2,price=$3,stock=$4 WHERE id=$5 RETURNING *', [name, description, price, stock, req.params.id]);
  r.rows[0] ? res.json(r.rows[0]) : res.status(404).json({ error: 'Not found' });
}));
app.delete('/api/products/:id', auth, admin, wrap(async (req, res) => {
  try { await pool.query('DELETE FROM products WHERE id=$1', [req.params.id]); res.json({ ok: true }); }
  catch { res.status(400).json({ error: 'Product is part of an order; set stock to 0 instead' }); }
}));

// ---------- Orders ----------
// Body: { items: [{ product_id, quantity }] }  (prices are read from DB, never trusted from client)
app.post('/api/orders', auth, wrap(async (req, res) => {
  const items = req.body.items || [];
  if (!items.length) return res.status(400).json({ error: 'Cart is empty' });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    let total = 0; const lines = [];
    for (const it of items) {
      const q = parseInt(it.quantity);
      const p = (await c.query('SELECT * FROM products WHERE id=$1 FOR UPDATE', [it.product_id])).rows[0];
      if (!p || q < 1) throw new Error('Invalid item');
      if (p.stock < q) throw new Error(`Not enough stock for ${p.name}`);
      await c.query('UPDATE products SET stock=stock-$1 WHERE id=$2', [q, p.id]);
      total += Number(p.price) * q; lines.push([p.id, q, p.price]);
    }
    const o = (await c.query('INSERT INTO orders(user_id,total) VALUES($1,$2) RETURNING *', [req.user.id, total])).rows[0];
    for (const l of lines) await c.query('INSERT INTO order_items(order_id,product_id,quantity,price) VALUES($1,$2,$3,$4)', [o.id, ...l]);
    await c.query('COMMIT');
    res.json(o);
  } catch (e) { await c.query('ROLLBACK'); res.status(400).json({ error: e.message }); }
  finally { c.release(); }
}));

app.get('/api/orders', auth, wrap(async (req, res) => {
  const where = req.user.role === 'admin' ? '' : 'WHERE o.user_id = $1';
  const params = req.user.role === 'admin' ? [] : [req.user.id];
  const r = await pool.query(`
    SELECT o.id,o.total,o.status,o.created_at,u.name AS customer,
      json_agg(json_build_object('name',p.name,'quantity',i.quantity,'price',i.price)) AS items
    FROM orders o JOIN users u ON u.id=o.user_id
    JOIN order_items i ON i.order_id=o.id JOIN products p ON p.id=i.product_id
    ${where} GROUP BY o.id,u.name ORDER BY o.id DESC`, params);
  res.json(r.rows);
}));

app.put('/api/orders/:id/status', auth, admin, wrap(async (req, res) => {
  const allowed = ['Placed', 'Shipped', 'Delivered', 'Cancelled'];
  if (!allowed.includes(req.body.status)) return res.status(400).json({ error: 'Bad status' });
  const r = await pool.query('UPDATE orders SET status=$1 WHERE id=$2 RETURNING *', [req.body.status, req.params.id]);
  res.json(r.rows[0]);
}));

// ---------- Startup: create tables + default admin ----------
(async () => {
  await pool.query(fs.readFileSync('schema.sql', 'utf8'));
  const a = await pool.query("SELECT 1 FROM users WHERE role='admin'");
  if (!a.rowCount) {
    await pool.query("INSERT INTO users(name,email,password,role) VALUES('Admin','admin@store.com',$1,'admin')", [await bcrypt.hash('admin123', 10)]);
    console.log('Default admin: admin@store.com / admin123');
  }
  app.listen(process.env.PORT || 3000, () => console.log('Running on http://localhost:' + (process.env.PORT || 3000)));
})();
