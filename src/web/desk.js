const $ = (id) => document.getElementById(id);
const words = (s) => (s ?? '').replaceAll('_', ' ');
let openId = null;
let shown = '';

// Text is always added as text, never as HTML, so an enquiry can't run code here.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function api(path, body) {
  const res = await fetch(`/api/${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (res.status === 401 && path !== 'login') showLogin();
  if (!res.ok) throw new Error(data.error);
  return data;
}

function showLogin() {
  $('login').hidden = false;
  $('desk').hidden = true;
  $('list').replaceChildren();
  $('detail').replaceChildren(el('p', { className: 'note', textContent: 'Choose an enquiry.' }));
  openId = null;
  shown = '';
}

const tags = (flags) => flags.map((f) => el('span', { className: 'tag', textContent: words(f) }));

async function refresh() {
  const { enquiries, modes } = await api('desk/enquiries');
  $('login').hidden = true;
  $('desk').hidden = false;
  $('modes').textContent = Object.entries(modes).map(([k, v]) => `${k}: ${v}`).join(' · ');
  const now = JSON.stringify(enquiries) + openId;
  if (now !== shown) {
    shown = now;
    const focused = document.activeElement?.dataset?.id;
    $('list').replaceChildren(...enquiries.map((e) => {
      const b = el('button', { className: e.id === openId ? 'item open' : 'item', onclick: () => open(e.id) },
        el('strong', { textContent: e.name }), el('span', { className: 'note', textContent: words(e.status) }),
        el('span', { textContent: e.summary ?? 'No summary' }), el('span', {}, ...tags(e.flags)));
      b.dataset.id = e.id;
      return b;
    }));
    if (!enquiries.length) $('list').append(el('p', { className: 'note', textContent: 'No enquiries yet.' }));
    if (focused) $('list').querySelector(`[data-id="${focused}"]`)?.focus();
  }
}

async function open(id) {
  openId = id;
  const e = await api(`desk/enquiries/${id}`);
  if (openId !== id) return;
  const status = el('p', { role: 'status' });
  const act = (path, body, label, className = '') => el('button', {
    textContent: label, className,
    onclick: async (event) => {
      event.target.disabled = true;
      try {
        await api(`desk/enquiries/${id}/${path}`, body?.() ?? {});
        await open(id);
        setTimeout(() => { if (openId === id) open(id).catch(() => {}); }, 1500);
      } catch (err) {
        status.textContent = err.message;
        event.target.disabled = false;
      }
    },
  });

  const parts = [
    el('h2', { textContent: e.name }), el('p', { className: 'note', textContent: `${e.email} · ${words(e.status)}` }),
    el('p', {}, ...tags(e.flags)), el('h3', { textContent: 'Enquiry' }), el('p', { className: 'message', textContent: e.message }),
  ];
  if (e.category) parts.push(el('p', { className: 'note', textContent:
    `${words(e.category)}, ${e.urgency} urgency. Model confidence ${e.confidence} (a hint only). Source: ${e.ai_source}` }));
  if (e.status === 'awaiting_review') {
    const reply = el('textarea', { rows: 8, value: e.draft ?? '' });
    parts.push(el('label', {}, e.draft ? 'Draft reply' : 'No AI draft. Write a reply', reply),
      el('div', { className: 'row' }, act('approve', () => ({ reply: reply.value }), 'Approve and send'),
        act('reject', null, 'Reject', 'quiet')));
  } else if (e.final_reply) {
    parts.push(el('h3', { textContent: 'Reply' }), el('p', { className: 'message', textContent: e.final_reply }));
  }
  if (e.status === 'send_unknown') parts.push(
    el('p', { textContent: 'We could not tell whether this email was sent. Check the mailbox first.' }),
    el('div', { className: 'row' }, act('mark-sent', null, 'It was sent'), act('mark-unsent', null, 'It was not sent', 'quiet')));
  parts.push(status, el('h3', { textContent: 'History' }), el('ol', {}, ...e.events.map((v) =>
    el('li', { textContent: `${new Date(v.at).toLocaleTimeString()} ${words(v.type)}${v.detail ? ` (${words(v.detail)})` : ''}` }))));
  $('detail').replaceChildren(...parts);
  await refresh();
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    await api('login', { password: form.password.value });
    form.reset();
    $('login-status').textContent = '';
    await refresh();
  } catch (err) {
    $('login-status').textContent = err.message;
  }
});
$('logout').addEventListener('click', () => api('desk/logout', {}).then(showLogin, () => {}));

refresh().catch(() => {});
setInterval(() => { if (!$('desk').hidden) refresh().catch(() => {}); }, 3000);
