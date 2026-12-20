import { api, restoreSession } from './api.js';
import { currentProject, state } from './state.js';
import { addTask, clearTasks, loadTasks, setSelecting, setUpTasks } from './tasks.js';
import { $, $$, clearErrors, confirmAction, el, onSubmit, runOnce, setUpDialogs, toast } from './ui.js';

const VIEWS = {
  inbox: 'Inbox',
  today: 'Today',
  upcoming: 'Upcoming',
  overdue: 'Overdue',
  all: 'All tasks',
};

function showScreen(id) {
  for (const screen of ['loading', 'fatal', 'auth', 'app']) $(`#${screen}`).hidden = screen !== id;
}

// ---------- Signing in and out ----------

async function startApp(user) {
  state.projects = await api('GET', '/projects');
  setUser(user);
  renderProjects();
  showScreen('app');
  showRoute();
}

function showAuthForm(name) {
  showScreen('auth');
  document.title = `${name === 'login' ? 'Log in' : 'Create account'} · TaskFlow`;
  $('#login-form').hidden = name !== 'login';
  $('#register-form').hidden = name !== 'register';
  $(`#${name}-form input`).focus();
}

function setUpAuth() {
  onSubmit($('#login-form'), async ({ email, password }) => {
    const { user } = await api('POST', '/auth/login', {
      email: email.value,
      password: password.value,
    });
    await startApp(user);
  });

  onSubmit($('#register-form'), async ({ name, email, password, confirmPassword }) => {
    const { user } = await api('POST', '/auth/register', {
      name: name.value,
      email: email.value,
      password: password.value,
      confirmPassword: confirmPassword.value,
    });
    await startApp(user);
    toast(`Welcome, ${user.name}`);
  });

  for (const button of $$('[data-auth]')) {
    button.addEventListener('click', () => { location.hash = `#/${button.dataset.auth}`; });
  }

  $('#logout').addEventListener('click', (event) =>
    runOnce(event.currentTarget, async () => {
      await api('POST', '/auth/logout').catch((err) => {
        if (err.status !== 401) throw err; // 401: already logged out
      });
      location.replace('/'); // a fresh page forgets everything about this user
    }),
  );
}

// ---------- Navigation ----------

// Addresses look like #/today, #/project/<id> and #/profile, so a refresh keeps the view.
// Without a login, every address except #/register leads to #/login.
function showRoute() {
  const [, name, id] = location.hash.split('/');
  if (!state.user) {
    if (name === 'login' || name === 'register') return showAuthForm(name);
    return location.replace('#/login');
  }
  const project = name === 'project' && state.projects.find((candidate) => candidate.id === id);
  const isProfile = name === 'profile';

  if (!project && !isProfile && !VIEWS[name]) return location.replace('#/inbox');

  for (const link of $$('#sidebar a')) {
    if (link.hash === location.hash) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('#tasks-screen').hidden = isProfile;
  $('#profile-screen').hidden = !isProfile;

  if (isProfile) {
    document.title = 'Edit profile · TaskFlow';
    fillProfile();
  } else {
    state.view = name;
    state.projectId = project ? project.id : null;
    state.search = '';
    $('#search').value = '';
    $('#project-actions').hidden = !project;
    renderTitle();
    setSelecting(false);
    clearTasks();
    loadTasks();
  }
  if (document.body.classList.contains('drawer-open')) {
    closeDrawer(isProfile ? $('#profile-title') : $('#view-title'));
  }
  window.scrollTo(0, 0);
}

function renderTitle() {
  const title = currentProject()?.name ?? VIEWS[state.view];
  $('#view-title').textContent = title;
  document.title = `${title} · TaskFlow`;
}

// On phones the sidebar is a drawer. While it is open the page behind it is inert.
function setDrawer(open) {
  document.body.classList.toggle('drawer-open', open);
  $('#menu-button').setAttribute('aria-expanded', String(open));
  $('#main').inert = open;
  $('.topbar').inert = open;
}

function closeDrawer(focusTarget = $('#menu-button')) {
  setDrawer(false);
  focusTarget.focus();
}

function setUpNavigation() {
  window.addEventListener('hashchange', showRoute);
  // A button, not a #main link: the address after # selects the view.
  $('#skip-link').addEventListener('click', () => $('#main section:not([hidden]) h1').focus());
  $('#menu-button').addEventListener('click', () => {
    setDrawer(true);
    $('#drawer-close').focus();
  });
  $('#drawer-close').addEventListener('click', () => closeDrawer());
  $('#drawer-backdrop').addEventListener('click', () => closeDrawer());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.body.classList.contains('drawer-open')) closeDrawer();
  });
  matchMedia('(max-width: 800px)').addEventListener('change', () => setDrawer(false));

  for (const button of $$('[data-add-task]')) {
    button.addEventListener('click', () => {
      // Close the drawer first, so focus returns to a visible button afterwards.
      if (document.body.classList.contains('drawer-open')) closeDrawer();
      addTask();
    });
  }
}

// ---------- Projects ----------

let editingProject = null;

function renderProjects() {
  $('#no-projects').hidden = state.projects.length > 0;
  $('#project-nav').replaceChildren(
    ...state.projects.map(({ id, name, color }) => {
      const dot = el('span', { class: 'dot' });
      dot.style.background = color;
      const href = `#/project/${id}`;
      return el('li', {}, el('a', { href, 'aria-current': href === location.hash && 'page' }, dot, name));
    }),
  );
}

function openProjectDialog(project) {
  if (document.body.classList.contains('drawer-open')) closeDrawer();
  editingProject = project;
  const form = $('#project-form');
  clearErrors(form);
  $('#project-dialog-title').textContent = project ? 'Edit project' : 'Add project';
  form.elements.name.value = project?.name ?? '';
  form.elements.color.value = project?.color ?? '#4f6bed';
  $('#project-dialog').showModal();
}

function setUpProjects() {
  $('#add-project').addEventListener('click', () => openProjectDialog(null));
  $('#edit-project').addEventListener('click', () => openProjectDialog(currentProject()));

  onSubmit($('#project-form'), async ({ name, color }) => {
    const body = { name: name.value, color: color.value };
    if (editingProject) {
      const saved = await api('PATCH', `/projects/${editingProject.id}`, body);
      state.projects = state.projects.map((project) => (project.id === saved.id ? saved : project));
    } else {
      const saved = await api('POST', '/projects', body);
      state.projects.push(saved);
      location.hash = `#/project/${saved.id}`;
    }
    $('#project-dialog').close();
    toast(editingProject ? 'Project saved' : 'Project added');
    renderProjects();
    renderTitle();
  });

  $('#delete-project').addEventListener('click', () => {
    const { id, name } = currentProject();
    confirmAction({
      title: 'Delete this project?',
      text: `“${name}” will be deleted. Its tasks are kept and move to your Inbox.`,
      button: 'Delete project',
      action: () => api('DELETE', `/projects/${id}`),
      after: () => {
        state.projects = state.projects.filter((project) => project.id !== id);
        renderProjects();
        location.hash = '#/inbox';
        $('#view-title').focus(); // the delete button is no longer there
        toast('Project deleted. Its tasks are in your Inbox.');
      },
    });
  });
}

// ---------- Profile ----------

function setUser(user) {
  state.user = user;
  document.documentElement.dataset.theme = user.theme;
  const words = user.name.split(/\s+/);
  const letters = words.length > 1 ? [words[0], words.at(-1)] : words;
  const initials = letters.map((word) => [...word][0]).join('').toUpperCase();
  for (const node of $$('[data-initials]')) node.textContent = initials;
  for (const node of $$('[data-user-name]')) node.textContent = user.name;
}

function fillProfile() {
  const form = $('#profile-form');
  clearErrors(form);
  form.elements.name.value = state.user.name;
  form.elements.email.value = state.user.email;
  updateEmailPassword();
  $(`#theme [value=${state.user.theme}]`).checked = true;
  $('#password-form').reset();
  clearErrors($('#password-form'));
  $('#password-form').elements.username.value = state.user.email; // helps password managers
}

// The current password is asked for only when the email is being changed.
function updateEmailPassword() {
  const changed = $('#profile-email').value.trim().toLowerCase() !== state.user.email;
  $('#email-password').hidden = !changed;
  $('#profile-password').required = changed;
  if (!changed) $('#profile-password').value = '';
}

function setUpProfile() {
  $('#profile-email').addEventListener('input', updateEmailPassword);

  onSubmit($('#profile-form'), async ({ name, email, currentPassword }) => {
    const { user } = await api('PATCH', '/auth/me', {
      name: name.value,
      email: email.value,
      ...(currentPassword.value && { currentPassword: currentPassword.value }),
    });
    setUser(user);
    fillProfile();
    toast('Profile saved');
  });

  onSubmit($('#password-form'), async ({ currentPassword, password, confirmPassword }) => {
    await api('POST', '/auth/password', {
      currentPassword: currentPassword.value,
      password: password.value,
      confirmPassword: confirmPassword.value,
    });
    fillProfile();
    toast('Password changed');
  });

  // One save at a time, so quick changes cannot arrive out of order.
  let saving = Promise.resolve();
  const saveTheme = (theme) => {
    saving = saving.then(async () => {
      try {
        const { user } = await api('PATCH', '/auth/me', { theme });
        setUser(user);
        toast('Theme saved');
      } catch (err) {
        toast(err.message, true);
      }
      $(`#theme [value=${state.user.theme}]`).checked = true;
    });
  };
  $('#theme').addEventListener('change', (event) => saveTheme(event.target.value));
  $('#theme-toggle').addEventListener('click', () => {
    const { theme } = state.user;
    const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    saveTheme(dark ? 'light' : 'dark');
  });
}

// ---------- Start ----------

setUpDialogs();
setUpAuth();
setUpNavigation();
setUpProjects();
setUpProfile();
setUpTasks();
$('#fatal-retry').addEventListener('click', () => location.reload());

try {
  await startApp(await restoreSession());
} catch (err) {
  if (err.status === 401) {
    showRoute();
  } else {
    $('#fatal-message').textContent = err.message;
    showScreen('fatal');
  }
}
