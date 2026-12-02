const form = document.getElementById('form');
const status = document.getElementById('status');
const button = form.querySelector('button');
let key = crypto.randomUUID();

// Edited text is a new enquiry. A retry of the same text keeps its key, so it can't be saved twice.
form.addEventListener('input', () => (key = crypto.randomUUID()));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = 'Sending…';
  try {
    const res = await fetch('/api/enquiries', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    form.reset();
    key = crypto.randomUUID();
    status.textContent = 'Enquiry received. A person will check the reply before it is sent.';
  } catch (err) {
    status.textContent = err instanceof TypeError ? 'Could not connect. Please try again.' : err.message;
  } finally {
    button.disabled = false;
  }
});
