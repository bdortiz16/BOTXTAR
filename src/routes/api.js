'use strict';

const express = require('express');
const { db } = require('../db');
const config = require('../config');
const money = require('../money');
const fin = require('../finance');
const reports = require('../reports');
const auth = require('../auth');
const users = require('../users');

const router = express.Router();
const { ValidationError } = money;

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ------------------------------- sesion --------------------------------- */

router.post('/auth/login', wrap(async (req, res) => {
  const session = await auth.login(req.body?.user, req.body?.password);
  if (!session) {
    // Sin ninguna cuenta guardada, decir "clave incorrecta" es enganioso: no
    // hay con que comparar. Pasa cuando el almacenamiento es temporal y la
    // instancia se reinicio, y la salida es crear la cuenta otra vez.
    if (await users.count() === 0 && !config.authEnabled) {
      return res.status(401).json({
        code: 'SIN_CUENTAS',
        error: config.ephemeralStorage
          ? 'No hay ninguna cuenta guardada. Como todavia no hay base de datos, '
            + 'los datos se borran cuando el servidor se reinicia. Crea tu cuenta de nuevo.'
          : 'Todavia no hay ninguna cuenta. Crea la primera para entrar.',
      });
    }
    return res.status(401).json({ error: 'Usuario o clave incorrectos.' });
  }
  auth.setSessionCookie(res, session);
  res.json({ user: session.user });
}));

router.post('/auth/register', wrap(async (req, res) => {
  const permiso = await users.canRegister(req.body?.code);
  if (!permiso.ok) return res.status(403).json({ error: permiso.reason });

  const creado = await users.create({
    username: req.body?.user,
    password: req.body?.password,
    name: req.body?.name,
    role: permiso.role,
  });
  auth.setSessionCookie(res, { user: creado.username, exp: Date.now() + 12 * 3600 * 1000 });
  res.status(201).json({ user: creado.username, role: creado.role });
}));

router.get('/auth/signup-state', wrap(async (req, res) => {
  const total = await users.count();
  res.json({
    first_account: total === 0,
    code_required: Boolean(config.signupCode),
    open: total === 0 || Boolean(config.signupCode),
    storage_ephemeral: config.ephemeralStorage,
    env_accounts: config.authEnabled,
  });
}));

router.post('/auth/logout', (req, res) => {
  auth.clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/auth/me', (req, res) => {
  if (config.allowAnonymous) return res.json({ user: 'local', auth_required: false });
  const session = auth.verify(auth.parseCookies(req.headers.cookie)[auth.COOKIE]);
  if (!session) return res.status(401).json({ error: 'No autenticado', auth_required: true });
  res.json({ user: session.user, auth_required: true });
});

router.use(auth.requireAuth);

/* ------------------------------ catalogo -------------------------------- */

router.get('/catalog', wrap(async (req, res) => {
  const categorias = await db.all(
    'SELECT * FROM categories WHERE active = 1 ORDER BY kind, sort_order, name'
  );
  res.json({
    categories: categorias,
    kinds: Object.entries(fin.KINDS).map(([code, k]) => ({
      code, label: k.label, needs_investment: k.needsInvestment, sign: k.sign,
    })),
    statuses: fin.STATUSES,
    currency: config.currency,
    decimals: fin.DECIMALS,
    today: fin.today(),
    warnings: config.warnings(),
    user: req.user,
  });
}));

router.post('/categories', wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const kind = String(req.body?.kind || '').toUpperCase();
  if (!name) throw new ValidationError('La categoría necesita un nombre');
  if (!['INVERSION', 'GASTO'].includes(kind)) throw new ValidationError('Tipo de categoría inválido');

  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  if (!slug) throw new ValidationError('Nombre de categoría inválido');

  const { m: orden } = await db.get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories');
  await db.run(
    `INSERT INTO categories (slug, name, kind, color, icon, sort_order)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (slug, kind) DO NOTHING`,
    [slug, name, kind, String(req.body?.color || '#16a34a').slice(0, 12),
     String(req.body?.icon || '').slice(0, 8), Number(orden) + 10]
  );
  res.status(201).json(await db.get('SELECT * FROM categories WHERE slug = ? AND kind = ?', [slug, kind]));
}));

/* ----------------------------- inversiones ------------------------------ */

router.get('/investments', wrap(async (req, res) => {
  res.json({ investments: await fin.listInvestments({ status: req.query.status }) });
}));

router.get('/investments/:id', wrap(async (req, res) => {
  const inv = await fin.getInvestment(req.params.id);
  if (!inv) return res.status(404).json({ error: 'Inversión no encontrada' });
  res.json(inv);
}));

router.post('/investments', wrap(async (req, res) => {
  const id = await fin.createInvestment(req.body || {}, req.user);
  res.status(201).json(await fin.getInvestment(id));
}));

router.put('/investments/:id', wrap(async (req, res) => {
  await fin.updateInvestment(req.params.id, req.body || {}, req.user);
  res.json(await fin.getInvestment(req.params.id));
}));

router.delete('/investments/:id', wrap(async (req, res) => {
  await fin.deleteInvestment(req.params.id, req.user);
  res.json({ ok: true });
}));

/* ----------------------------- movimientos ------------------------------ */

router.get('/movements', wrap(async (req, res) => {
  res.json({
    movements: await fin.listMovements({
      from: req.query.from, to: req.query.to, kind: req.query.kind,
      investmentId: req.query.investment_id, limit: Number(req.query.limit || 100),
    }),
  });
}));

router.post('/movements', wrap(async (req, res) => {
  const id = await fin.createMovement(req.body || {}, req.user);
  const mov = await db.get('SELECT * FROM movements WHERE id = ?', [id]);
  res.status(201).json(mov);
}));

router.delete('/movements/:id', wrap(async (req, res) => {
  await fin.deleteMovement(req.params.id, req.user);
  res.json({ ok: true });
}));

/* ------------------------------- informes ------------------------------- */

router.get('/dashboard', wrap(async (req, res) => {
  const data = await reports.dashboard();
  const cuenta = await users.findByUsername(req.user);
  const hora = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone, hour: '2-digit', hour12: false,
  }).format(new Date()));

  res.json({
    ...data,
    user: { username: req.user, name: cuenta?.name || '', role: cuenta?.role || '' },
    greeting: hora < 12 ? 'Buenos días' : hora < 19 ? 'Buenas tardes' : 'Buenas noches',
  });
}));

router.get('/export.csv', wrap(async (req, res) => {
  const csv = await reports.toCsv({ from: req.query.from, to: req.query.to });
  const nombre = `coinland_${req.query.from || 'inicio'}_${req.query.to || 'hoy'}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send('﻿' + csv);   // BOM para que Excel lea los acentos
}));

module.exports = router;
