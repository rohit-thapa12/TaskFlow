export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// el('button', { class: 'icon', onclick: save }, 'Save'). Text is never parsed as HTML.
export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value === true) node.setAttribute(name, '');
    else if (value !== false && value != null) node.setAttribute(name, value);
  }
  node.append(...children.filter((child) => child != null && child !== false));
  return node;
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

export const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// ---------- Notifications ----------

export function toast(message, isError = false) {
  const node = el(
    'div',
    { class: isError ? 'toast error' : 'toast', role: isError && 'alert' },
    message,
    el('button', { type: 'button', class: 'icon', 'aria-label': 'Dismiss', onclick: close }, icon('close')),
  );
  function close() {
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 250);
  }
  $('#toasts').append(node);
  const delay = isError ? 10000 : 4000;
  // Stay while the user is reading or about to press Dismiss.
  const closeWhenIdle = () =>
    node.matches(':hover, :focus-within') ? setTimeout(closeWhenIdle, delay) : close();
  setTimeout(closeWhenIdle, delay);
}

// Runs an action once, even when its button is clicked repeatedly.
export async function runOnce(button, action) {
  if (button.getAttribute('aria-disabled') === 'true') return;
  button.setAttribute('aria-disabled', 'true'); // unlike "disabled", this keeps focus
  try {
    await action();
  } catch (err) {
    toast(err.message, true);
  } finally {
    button.removeAttribute('aria-disabled');
  }
}

// ---------- Forms ----------

function showFieldError(input, message) {
  const field = input.closest('.field');
  $('.field-error', field)?.remove();
  const id = `${input.id}-error`;
  field.append(el('p', { class: 'field-error', id }, message));
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', id);
}

function clearFieldError(input) {
  if (!input.hasAttribute('aria-invalid')) return;
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
  $('.field-error', input.closest('.field'))?.remove();
}

export function clearErrors(form) {
  $('.form-error', form).hidden = true;
  [...form.elements].forEach(clearFieldError);
}

function showErrors(form, err) {
  let firstInput;
  for (const [path, message] of Object.entries(err.fields ?? {})) {
    const input = form.elements[path.split('.')[0]]; // "tags.0" belongs to "tags"
    if (input?.id) {
      showFieldError(input, message);
      firstInput ??= input;
    }
  }
  if (firstInput) return firstInput.focus();
  const box = $('.form-error', form);
  box.textContent = err.message;
  box.hidden = false;
}

const isBusy = (form) => form.getAttribute('aria-busy') === 'true';

// Shared by every form: inline validation, one request at a time, and errors
// that leave the user's input untouched.
export function onSubmit(form, save) {
  const submitButton = $('button:not([type])', form);
  form.noValidate = true; // we show the browser's messages inline instead
  form.addEventListener('input', (event) => clearFieldError(event.target));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isBusy(form)) return;
    clearErrors(form);

    const invalid = [...form.elements].filter((input) => !input.checkValidity());
    invalid.forEach((input) => showFieldError(input, input.validationMessage));
    if (invalid.length) return invalid[0].focus();

    form.setAttribute('aria-busy', 'true');
    submitButton.setAttribute('aria-disabled', 'true');
    try {
      await save(form.elements);
    } catch (err) {
      showErrors(form, err);
    } finally {
      form.removeAttribute('aria-busy');
      submitButton.removeAttribute('aria-disabled');
    }
  });
}

// ---------- Dialogs ----------
// <dialog> already traps focus, closes on Escape and restores focus.

export function setUpDialogs() {
  for (const dialog of $$('dialog')) {
    const form = $('form', dialog);
    // Stay open until a pending request has succeeded or failed.
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isBusy(form)) event.preventDefault();
    });
    dialog.addEventListener('cancel', (event) => {
      if (event.target === dialog && isBusy(form)) event.preventDefault();
    });
    for (const button of $$('[data-close]', dialog)) {
      button.addEventListener('click', () => isBusy(form) || dialog.close());
    }
  }
  onSubmit($('#confirm-form'), async () => {
    await confirmedAction();
    $('#confirm-dialog').close();
    afterConfirm();
  });
}

let confirmedAction;
let afterConfirm;

// action runs while the dialog is open, so a failure is shown inside it.
export function confirmAction({ title, text, button, action, after }) {
  confirmedAction = action;
  afterConfirm = after;
  clearErrors($('#confirm-form'));
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-submit').textContent = button;
  $('#confirm-dialog').showModal();
}

// ---------- List animation ----------

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// Replaces the list's items. Items are matched by data-id: existing ones slide
// to their new place, new ones fade in and removed ones fade out.
export function updateList(list, items) {
  const listBox = list.getBoundingClientRect();
  const previous = new Map();
  for (const item of $$(':scope > li:not([inert])', list)) {
    const { left, top, width, height } = item.getBoundingClientRect();
    previous.set(item.dataset.id, { item, left: left - listBox.left, top: top - listBox.top, width, height });
  }

  list.replaceChildren(...items);
  if (reducedMotion.matches) return;

  const options = { duration: 200, easing: 'ease-out' };
  const newBox = list.getBoundingClientRect();
  for (const item of items) {
    const old = previous.get(item.dataset.id);
    previous.delete(item.dataset.id);
    if (!old) {
      item.animate([{ opacity: 0, transform: 'translateY(-6px)' }, {}], options);
      continue;
    }
    const box = item.getBoundingClientRect();
    const x = old.left - (box.left - newBox.left);
    const y = old.top - (box.top - newBox.top);
    if (x || y) item.animate([{ transform: `translate(${x}px, ${y}px)` }, {}], options);
  }

  for (const { item, left, top, width, height } of previous.values()) {
    item.inert = true;
    item.style.cssText = `position: absolute; left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px;`;
    list.append(item);
    const fade = item.animate([{}, { opacity: 0, transform: 'scale(0.95)' }], options);
    fade.onfinish = () => item.remove();
  }
}
