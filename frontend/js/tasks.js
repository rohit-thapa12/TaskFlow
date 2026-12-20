import { api } from './api.js';
import { formatDueDate, toDateString } from './dates.js';
import { currentProject, state } from './state.js';
import {
  $,
  $$,
  clearErrors,
  confirmAction,
  el,
  icon,
  onSubmit,
  plural,
  runOnce,
  toast,
  updateList,
} from './ui.js';

const PRIORITIES = { 1: 'High', 2: 'Medium', 3: 'Low' };
const EMPTY_TEXT = {
  inbox: 'Your inbox is clear. Tasks without a project land here.',
  today: 'Nothing is due today.',
  upcoming: 'Nothing is scheduled after today.',
  overdue: 'Nothing is overdue. You are on track.',
  all: 'You have no tasks yet.',
  project: 'This project has no tasks yet.',
};

// ---------- Loading ----------

let latestLoad = 0;

export async function loadTasks() {
  const load = ++latestLoad;
  state.today = toDateString();

  const query = new URLSearchParams({ sort: state.sort });
  if (state.view === 'project') query.set('projectId', state.projectId);
  else if (state.view !== 'all') query.set('view', state.view);
  if (['today', 'upcoming', 'overdue'].includes(state.view)) query.set('today', state.today);
  if (state.status) query.set('completed', state.status);
  if (state.search) query.set('q', state.search);

  $('#list-error').hidden = true;
  $('#list-loading').textContent = 'Loading tasks…';
  $('#task-list').setAttribute('aria-busy', 'true');
  // Placeholders only for an empty screen: tasks already shown stay until the new ones arrive.
  $('#task-skeletons').hidden = state.tasks.length > 0 || !$('#empty').hidden;
  try {
    const { tasks, counts } = await api('GET', `/tasks?${query}`);
    if (load !== latestLoad) return; // a newer request is on its way
    state.tasks = tasks;
    // Never act on tasks the user can no longer see.
    const visible = new Set(tasks.map((task) => task.id));
    state.selected = new Set([...state.selected].filter((id) => visible.has(id)));
    $('#task-skeletons').hidden = true;
    renderTasks();
    for (const node of $$('[data-count]')) node.textContent = counts[node.dataset.count];
  } catch (err) {
    if (load !== latestLoad) return;
    if (err.status === 401 && !$('dialog[open]')) return location.reload();
    clearTasks(); // old tasks under a new heading or filter would be misleading
    $('#list-error p').textContent = err.message;
    $('#list-error').hidden = false;
  } finally {
    if (load === latestLoad) {
      $('#list-loading').textContent = '';
      $('#task-list').removeAttribute('aria-busy');
      $('#task-skeletons').hidden = true;
    }
  }
}

export function clearTasks() {
  state.tasks = [];
  state.selected.clear();
  $('#task-list').replaceChildren();
  $('#empty').hidden = true;
  for (const node of $$('[data-count]')) node.textContent = '';
  renderBulkBar();
}

// ---------- Rendering ----------

function renderTasks() {
  const list = $('#task-list');
  const focused = list.contains(document.activeElement) && document.activeElement;
  const focusedIndex = focused && $$('.task:not([inert])', list).indexOf(focused.closest('.task'));

  updateList(list, state.tasks.map(renderTask));

  if (focused) {
    // The focused element was replaced: find its successor, or a neighbour if it is gone.
    const neighbour = list.children[Math.min(focusedIndex, state.tasks.length - 1)];
    const target =
      $(`.task:not([inert]) [data-focus="${focused.dataset.focus}"]`, list) ??
      (neighbour && $('.task-title', neighbour)) ??
      $('#view-title');
    target.focus();
  }

  $('#empty').hidden = state.tasks.length > 0;
  $('#empty-text').textContent = emptyText();
  renderBulkBar();
}

function emptyText() {
  if (state.search) return `No tasks match “${state.search}”.`;
  if (state.status === 'true') {
    return ['upcoming', 'overdue'].includes(state.view)
      ? 'This view only lists unfinished tasks.'
      : 'No completed tasks here yet.';
  }
  if (state.status === 'false') return 'No pending tasks here.';
  return EMPTY_TEXT[state.view];
}

function renderTask(task) {
  const { id, title, isCompleted } = task;
  const focus = (name) => ({ 'data-focus': `${id}-${name}` });

  return el(
    'li',
    { class: isCompleted ? 'task done' : 'task', 'data-id': id },
    state.selecting &&
      el('input', {
        type: 'checkbox',
        'aria-label': `Select ${title}`,
        checked: state.selected.has(id),
        onchange: (event) => select(id, event.target.checked),
        ...focus('select'),
      }),
    el(
      'button',
      {
        type: 'button',
        class: 'toggle',
        role: 'checkbox',
        'aria-checked': String(isCompleted),
        'aria-label': `Completed: ${title}`,
        onclick: (event) => toggleTask(event.currentTarget, task),
        ...focus('toggle'),
      },
      el('span', {}, icon('check')),
    ),
    renderDueDate(task),
    el(
      'div',
      { class: 'task-body' },
      el(
        'button',
        {
          type: 'button',
          class: 'task-title',
          'aria-haspopup': 'dialog',
          onclick: (event) => openTask(event.currentTarget, id),
          ...focus('title'),
        },
        title,
      ),
      task.description && el('p', { class: 'task-description' }, task.description),
      renderMeta(task),
    ),
    el(
      'div',
      { class: 'task-actions' },
      el(
        'button',
        {
          type: 'button',
          class: 'icon',
          'aria-label': `Edit ${title}`,
          'aria-haspopup': 'dialog',
          title: 'Edit',
          onclick: (event) => openTask(event.currentTarget, id),
          ...focus('edit'),
        },
        icon('edit'),
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'icon',
          'aria-label': `Duplicate ${title}`,
          title: 'Duplicate',
          onclick: (event) => runOnce(event.currentTarget, () => duplicateTask(task)),
          ...focus('duplicate'),
        },
        icon('copy'),
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'icon',
          'aria-label': `Delete ${title}`,
          title: 'Delete',
          onclick: () => deleteTask(task),
          ...focus('delete'),
        },
        icon('trash'),
      ),
    ),
  );
}

function renderDueDate({ dueDate, isCompleted }) {
  if (!dueDate) return el('p', { class: 'due' }, 'No due date');
  const late = !isCompleted && dueDate < state.today;
  return el(
    'p',
    { class: late ? 'due late' : 'due set' },
    icon(late ? 'overdue' : 'today'),
    `${late ? 'Overdue: ' : 'Due: '}${formatDueDate(dueDate, state.today)}`,
  );
}

function renderMeta({ repeat, priority, checklist, projectId, tags }) {
  const project =
    state.view !== 'project' && state.projects.find((candidate) => candidate.id === projectId);
  const done = checklist.filter((item) => item.isCompleted).length;

  return el(
    'p',
    { class: 'meta' },
    repeat !== 'none' && el('span', {}, icon('repeat'), `Repeats ${repeat}`),
    PRIORITIES[priority] &&
      el('span', { class: `p${priority}` }, icon('flag'), `${PRIORITIES[priority]} priority`),
    checklist.length > 0 &&
      el('span', {}, icon('check'), `${done} of ${checklist.length} steps`),
    project && el('span', {}, project.name),
    ...tags.map((tag) => el('span', {}, `#${tag}`)),
  );
}

// ---------- Single task actions ----------

// The checkbox changes only after the server has confirmed the update.
const toggleTask = (button, task) =>
  runOnce(button, async () => {
    const { isCompleted } = await api('PATCH', `/tasks/${task.id}`, {
      isCompleted: !task.isCompleted,
    });
    button.setAttribute('aria-checked', String(isCompleted));
    toast(isCompleted ? 'Task completed' : 'Task reopened');
    await loadTasks();
  });

async function duplicateTask(task) {
  const { title, description, dueDate, repeat, priority, tags, projectId, checklist } = task;
  await api('POST', '/tasks', {
    title: `${title.slice(0, 93)} (copy)`,
    description,
    dueDate,
    repeat,
    priority,
    tags,
    projectId,
    checklist: checklist.map(({ text }) => ({ text })),
  });
  toast('Task duplicated');
  await loadTasks();
}

function deleteTask({ id, title }) {
  confirmAction({
    title: 'Delete this task?',
    text: `“${title}” will be permanently deleted.`,
    button: 'Delete task',
    action: () => api('DELETE', `/tasks/${id}`),
    after: () => {
      toast('Task deleted');
      loadTasks();
    },
  });
}

// ---------- Task editor ----------

const form = $('#task-form');
const dialog = $('#task-dialog');
let editingId = null;

// Opens the current version from the server, not the one in the list.
const openTask = (button, id) =>
  runOnce(button, async () => openEditor(await api('GET', `/tasks/${id}`)));

function openEditor(task) {
  editingId = task?.id ?? null;
  const values = task ?? {
    title: '',
    description: '',
    isCompleted: false,
    dueDate: state.view === 'today' ? toDateString() : null,
    repeat: 'none',
    priority: 4,
    tags: [],
    projectId: currentProject()?.id ?? null,
    checklist: [],
  };

  clearErrors(form);
  $('#task-dialog-title').textContent = task ? 'Task details' : 'Add task';
  $('#task-submit').textContent = task ? 'Save changes' : 'Add task';
  $('#completed-field').hidden = !task;
  $('#task-project').replaceChildren(
    el('option', { value: '' }, 'Inbox'),
    ...state.projects.map(({ id, name }) => el('option', { value: id }, name)),
  );

  const fields = form.elements;
  fields.title.value = values.title;
  fields.description.value = values.description;
  fields.isCompleted.checked = values.isCompleted;
  fields.dueDate.value = values.dueDate ?? '';
  fields.repeat.value = values.repeat;
  fields.priority.value = values.priority;
  fields.projectId.value = values.projectId ?? '';
  fields.tags.value = values.tags.join(', ');
  $('#checklist').replaceChildren(...values.checklist.map(checklistRow));

  dialog.showModal();
  $('.dialog-body', dialog).scrollTop = 0;
}

function checklistRow({ text = '', isCompleted = false } = {}) {
  const row = el(
    'li',
    {},
    el('input', { type: 'checkbox', checked: isCompleted, 'aria-label': 'Step completed' }),
    el('input', {
      type: 'text',
      value: text,
      maxlength: 200,
      'aria-label': 'Step',
      autocomplete: 'off',
      onkeydown: (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault(); // add another step instead of saving the task
        addChecklistRow(row);
      },
    }),
    el(
      'button',
      {
        type: 'button',
        class: 'icon',
        'aria-label': 'Remove step',
        onclick: () => {
          const next = row.nextElementSibling ?? row.previousElementSibling;
          row.remove();
          (next ? $('[type=text]', next) : $('#add-checklist-item')).focus();
        },
      },
      icon('close'),
    ),
  );
  return row;
}

function addChecklistRow(after) {
  const row = checklistRow();
  if (after) after.after(row);
  else $('#checklist').append(row);
  $('[type=text]', row).focus();
}

async function saveTask(fields) {
  const body = {
    title: fields.title.value,
    description: fields.description.value,
    isCompleted: fields.isCompleted.checked,
    dueDate: fields.dueDate.value || null,
    repeat: fields.repeat.value,
    priority: Number(fields.priority.value),
    projectId: fields.projectId.value || null,
    tags: fields.tags.value.split(',').map((tag) => tag.trim()).filter(Boolean),
    checklist: $$('#checklist li')
      .map((row) => ({
        text: $('[type=text]', row).value.trim(),
        isCompleted: $('[type=checkbox]', row).checked,
      }))
      .filter((item) => item.text),
  };
  const saved = editingId
    ? await api('PATCH', `/tasks/${editingId}`, body)
    : await api('POST', '/tasks', body);

  const project = state.projects.find(({ id }) => id === saved.projectId);
  // Close first: focus returns to the list, where renderTasks can keep it.
  dialog.close();
  toast(editingId ? 'Changes saved' : `Task added to ${project?.name ?? 'Inbox'}`);
  if (!$('#tasks-screen').hidden) loadTasks();
}

// ---------- Selecting several tasks ----------

function select(id, isSelected) {
  if (isSelected) state.selected.add(id);
  else state.selected.delete(id);
  renderBulkBar();
}

function renderBulkBar() {
  const count = state.selected.size;
  $('#select-mode').setAttribute('aria-pressed', String(state.selecting));
  $('#bulk-bar').hidden = !state.selecting;
  $('#selected-count').textContent = `${count} selected`;
  const selectAll = $('#select-all');
  selectAll.checked = count > 0 && count === state.tasks.length;
  selectAll.indeterminate = count > 0 && count < state.tasks.length;
}

export function setSelecting(selecting) {
  state.selecting = selecting;
  state.selected.clear();
}

function runBulk(button) {
  const { bulk: action } = button.dataset;
  const ids = [...state.selected];
  if (!ids.length) return toast('Select at least one task first', true);

  const count = plural(ids.length, 'task');
  const send = () => api('POST', '/tasks/bulk', { action, ids });
  const finish = (verb) => {
    setSelecting(false);
    $('#select-mode').focus(); // the bar that held focus disappears
    toast(`${count} ${verb}`);
    return loadTasks();
  };

  if (action === 'delete') {
    confirmAction({
      title: `Delete ${count}?`,
      text: `${count} will be permanently deleted.`,
      button: `Delete ${count}`,
      action: send,
      after: () => finish('deleted'),
    });
  } else {
    runOnce(button, async () => {
      await send();
      await finish(action === 'complete' ? 'completed' : 'reopened');
    });
  }
}

// ---------- Events ----------

export function setUpTasks() {
  onSubmit(form, saveTask);
  $('#add-checklist-item').addEventListener('click', () => addChecklistRow());
  $('#list-retry').addEventListener('click', loadTasks);

  let searchTimer;
  $('#search').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = event.target.value.trim();
      loadTasks();
    }, 250);
  });
  $('#sort').addEventListener('change', (event) => {
    state.sort = event.target.value;
    loadTasks();
  });
  $('#status-filter').addEventListener('change', (event) => {
    state.status = event.target.value;
    loadTasks();
  });

  $('#select-mode').addEventListener('click', () => {
    setSelecting(!state.selecting);
    renderTasks();
  });
  $('#select-all').addEventListener('change', (event) => {
    state.selected = new Set(event.target.checked ? state.tasks.map(({ id }) => id) : []);
    renderTasks();
  });
  for (const button of $$('[data-bulk]')) button.addEventListener('click', () => runBulk(button));

  // Move tasks between Today, Upcoming and Overdue when midnight passes.
  const checkDate = () => {
    if (state.today && state.today !== toDateString() && !$('#tasks-screen').hidden) loadTasks();
  };
  setInterval(checkDate, 30000);
  document.addEventListener('visibilitychange', checkDate);
}

export const addTask = () => openEditor(null);
