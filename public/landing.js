'use strict';

/* Página pública: ventana de acceso y de alta de cuenta. */

const $ = (sel) => document.querySelector(sel);
const modal = $('#modal');
const tabLogin = $('#tab-login');
const tabRegister = $('#tab-register');
const formLogin = $('#form-login');
const formRegister = $('#form-register');
const msgBox = $('#msg');

let signupState = null;

function message(text, kind) {
  msgBox.innerHTML = '';
  if (!text) return;
  const el = document.createElement('div');
  el.className = `msg ${kind || ''}`;
  el.textContent = text;
  msgBox.appendChild(el);
}

function showTab(which, { keepMessage } = {}) {
  const login = which === 'login';
  tabLogin.setAttribute('aria-selected', String(login));
  tabRegister.setAttribute('aria-selected', String(!login));
  formLogin.hidden = !login;
  formRegister.hidden = login;
  if (!keepMessage) message('');
  loadSignupState();
  setTimeout(() => (login ? $('#li-user') : $('#re-name')).focus(), 60);
}

function open(which) {
  showTab(which);
  if (!modal.open) modal.showModal();
}

/**
 * Con almacenamiento temporal la cuenta se pierde al reiniciarse el servidor.
 * Decirlo en la ventana evita que alguien pruebe su clave cinco veces
 * creyendo que la escribió mal.
 */
function storageNote() {
  const caja = $('#storage-note');
  if (!caja || !signupState) return;
  if (!signupState.storage_ephemeral) { caja.hidden = true; return; }
  caja.hidden = false;
  caja.textContent = signupState.env_accounts
    ? 'Los datos de esta instancia son temporales. Tu cuenta puede haberse borrado; '
      + 'las credenciales configuradas por el administrador siguen funcionando.'
    : 'Los datos de esta instancia son temporales: si el servidor se reinició, '
      + 'tendrás que crear tu cuenta otra vez.';
}

async function loadSignupState() {
  const hint = $('#reg-hint');
  const codeField = $('#code-field');
  try {
    if (!signupState) signupState = await (await fetch('/api/auth/signup-state')).json();
    storageNote();
    codeField.hidden = !signupState.code_required;
    $('#re-code').required = Boolean(signupState.code_required);

    if (signupState.first_account) {
      hint.textContent = 'Esta será la primera cuenta: queda como administrador.';
    } else if (signupState.code_required) {
      hint.textContent = 'Necesitas el código de invitación.';
    } else {
      hint.textContent = 'El registro está cerrado. Pídele acceso al administrador.';
      formRegister.querySelector('button[type=submit]').disabled = true;
    }
  } catch {
    hint.textContent = 'No se pudo comprobar el estado del registro.';
  }
}

async function submit(form, url, body) {
  const button = form.querySelector('button[type=submit]');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Un momento…';
  message('');
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.code === 'SIN_CUENTAS') {
        // No es un error de credenciales: no hay con qué compararlas.
        button.disabled = false;
        button.textContent = original;
        signupState = null;
        const usuario = $('#li-user').value.trim();
        showTab('register', { keepMessage: true });
        message(data.error, 'bad');
        if (usuario) $('#re-user').value = usuario;
        return;
      }
      throw new Error(data.error || `Error ${res.status}`);
    }
    message('Listo, entrando…', 'ok');
    window.location.href = '/app';
  } catch (err) {
    message(err.message, 'bad');
    button.disabled = false;
    button.textContent = original;
  }
}

formLogin.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(formLogin, '/api/auth/login', {
    user: $('#li-user').value, password: $('#li-pass').value,
  });
});

formRegister.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(formRegister, '/api/auth/register', {
    user: $('#re-user').value, password: $('#re-pass').value,
    name: $('#re-name').value, code: $('#re-code').value,
  });
});

tabLogin.addEventListener('click', () => showTab('login'));
tabRegister.addEventListener('click', () => showTab('register'));
for (const b of document.querySelectorAll('[data-open]')) {
  b.addEventListener('click', () => open(b.dataset.open));
}
for (const b of document.querySelectorAll('[data-close]')) {
  b.addEventListener('click', () => modal.close());
}
modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });

if (new URLSearchParams(window.location.search).has('login')) open('login');
