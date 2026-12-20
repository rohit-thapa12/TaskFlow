import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import { createToken } from '../src/tokens.js';

// Each run gets its own database, which is dropped at the end.
const uri = new URL(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017');
uri.pathname = `/taskflow_test_${randomUUID().slice(0, 8)}`;

const JWT_SECRET = 'test-secret';
const PASSWORD = 'correct horse 1';
const MISSING_ID = 'a'.repeat(24);
const servers = [];
let baseUrl;

async function startServer(options) {
  await connectDatabase(uri.href);
  const app = createApp({ jwtSecret: JWT_SECRET, authLimit: 1000, ...options });
  const server = app.listen(0);
  servers.push(server);
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${server.address().port}/api`;
}

// A tiny browser: remembers its cookie and login token.
class Client {
  constructor(url = baseUrl) {
    this.url = url;
  }

  async request(method, path, body, headers = {}) {
    const response = await fetch(this.url + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Cookie: this.cookie ?? '',
        ...(this.token && { Authorization: `Bearer ${this.token}` }),
        ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const setCookie = response.headers.getSetCookie()[0];
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    if (json?.token) this.token = json.token;
    return { status: response.status, body: json, text, setCookie };
  }

  get = (path) => this.request('GET', path);
  post = (path, body) => this.request('POST', path, body);
  patch = (path, body) => this.request('PATCH', path, body);
  delete = (path) => this.request('DELETE', path);

  async login(email, password = PASSWORD) {
    return this.post('/auth/login', { email, password });
  }
}

async function newUser(name = 'Test User') {
  const client = new Client();
  client.email = `${randomUUID()}@example.com`;
  const response = await client.post('/auth/register', {
    name,
    email: client.email,
    password: PASSWORD,
    confirmPassword: PASSWORD,
  });
  assert.equal(response.status, 201);
  return client;
}

const titles = (response) => response.body.tasks.map((task) => task.title);

before(async () => {
  baseUrl = await startServer();
});

after(async () => {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe('accounts', () => {
  test('registration normalizes the email and never returns the password hash', async () => {
    const client = new Client();
    const email = `Mixed.${randomUUID()}@Example.COM`;
    const body = { name: ' Ada ', email: ` ${email} `, password: PASSWORD, confirmPassword: PASSWORD };
    const created = await client.post('/auth/register', body);
    assert.equal(created.status, 201);
    assert.equal(created.body.user.email, email.toLowerCase());
    assert.equal(created.body.user.name, 'Ada');
    assert.doesNotMatch(created.text, /hash|sessionVersion|_id/i);
    assert.match(created.setCookie, /HttpOnly/i);
    assert.match(created.setCookie, /SameSite=Strict/i);

    const duplicate = await client.post('/auth/register', body);
    assert.equal(duplicate.status, 409);
    assert.ok(duplicate.body.error.fields.email);
  });

  test('simultaneous registrations create one account', async () => {
    const email = `${randomUUID()}@example.com`;
    const statuses = await Promise.all(
      [1, 2, 3].map(async () => {
        const client = new Client();
        const body = { name: 'A', email, password: PASSWORD, confirmPassword: PASSWORD };
        return (await client.post('/auth/register', body)).status;
      }),
    );
    assert.deepEqual(statuses.sort(), [201, 409, 409]);
  });

  test('registration reports each invalid field', async () => {
    const client = new Client();
    const response = await client.post('/auth/register', {
      name: ' ',
      email: 'nope',
      password: 'short',
      confirmPassword: 'short',
    });
    assert.equal(response.status, 400);
    assert.deepEqual(Object.keys(response.body.error.fields).sort(), ['email', 'name', 'password']);

    const mismatch = await client.post('/auth/register', {
      name: 'A',
      email: 'a@example.com',
      password: PASSWORD,
      confirmPassword: 'something else',
    });
    assert.equal(mismatch.status, 400);
    assert.ok(mismatch.body.error.fields.confirmPassword);
  });

  test('login returns a token and rejects bad credentials', async () => {
    const { email } = await newUser();
    const client = new Client();

    const wrong = await client.post('/auth/login', { email, password: 'wrong password' });
    const unknown = await client.post('/auth/login', { email: 'no@example.com', password: 'x' });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, unknown.body);

    const injection = await client.post('/auth/login', { email: { $ne: null }, password: 'x' });
    assert.equal(injection.status, 400);

    const ok = await client.post('/auth/login', { email: email.toUpperCase(), password: PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal((await client.get('/auth/me')).body.user.email, email);
  });

  test('the refresh cookie restores a login until logout', async () => {
    const client = await newUser();
    client.token = null; // what a page refresh does
    assert.equal((await client.get('/tasks')).status, 401); // the cookie alone is not enough
    const restored = await client.post('/auth/refresh');
    assert.equal(restored.status, 200);
    assert.equal(restored.body.user.email, client.email);
    assert.equal((await client.get('/tasks')).status, 200);

    const loggedOut = await client.post('/auth/logout');
    assert.equal(loggedOut.status, 204);
    assert.match(loggedOut.setCookie, /^taskflow\.refresh=;/);
    assert.equal((await new Client().post('/auth/refresh')).status, 204); // no cookie: a guest
  });

  test('forged, expired and misused tokens are rejected', async () => {
    const client = await newUser();
    const { id } = (await client.get('/auth/me')).body.user;
    const user = { id, sessionVersion: 0 };
    const claims = { sessionVersion: 0, sub: id, aud: 'api' };
    const statusWith = async (token) => {
      client.token = token;
      return (await client.get('/tasks')).status;
    };

    assert.equal(await statusWith(createToken(JWT_SECRET, user, 'api')), 200);
    assert.equal(await statusWith(createToken('another-secret', user, 'api')), 401);
    assert.equal(await statusWith(createToken(JWT_SECRET, user, 'refresh')), 401);
    assert.equal(await statusWith(jwt.sign(claims, JWT_SECRET, { expiresIn: -1 })), 401);
    assert.equal(await statusWith(jwt.sign(claims, null, { algorithm: 'none' })), 401);
    assert.equal(await statusWith('nonsense'), 401);
  });

  test('every private route requires a login', async () => {
    const guest = new Client();
    for (const [method, path] of [
      ['GET', '/auth/me'],
      ['PATCH', '/auth/me'],
      ['POST', '/auth/password'],
      ['POST', '/auth/logout'],
      ['GET', '/tasks'],
      ['POST', '/tasks'],
      ['POST', '/tasks/bulk'],
      ['GET', `/tasks/${MISSING_ID}`],
      ['PATCH', `/tasks/${MISSING_ID}`],
      ['DELETE', `/tasks/${MISSING_ID}`],
      ['GET', '/projects'],
      ['POST', '/projects'],
      ['PATCH', `/projects/${MISSING_ID}`],
      ['DELETE', `/projects/${MISSING_ID}`],
    ]) {
      assert.equal((await guest.request(method, path)).status, 401, `${method} ${path}`);
    }
  });

  test('profile edits persist, and email changes need the current password', async () => {
    const client = await newUser();
    const other = await newUser();
    const email = `${randomUUID()}@example.com`;

    const renamed = await client.patch('/auth/me', { name: 'New Name', theme: 'dark' });
    assert.equal(renamed.status, 200);
    assert.equal((await client.patch('/auth/me', { email })).status, 400);
    const wrong = await client.patch('/auth/me', { email, currentPassword: 'wrong' });
    assert.equal(wrong.status, 400);
    assert.ok(wrong.body.error.fields.currentPassword);

    const taken = await client.patch('/auth/me', { email: other.email, currentPassword: PASSWORD });
    assert.equal(taken.status, 409);
    const changed = await client.patch('/auth/me', { email, currentPassword: PASSWORD });
    assert.equal(changed.status, 200);

    const { user } = (await client.get('/auth/me')).body;
    assert.deepEqual([user.name, user.theme, user.email], ['New Name', 'dark', email]);

    assert.equal((await client.patch('/auth/me', {})).status, 400);
    assert.equal((await client.patch('/auth/me', { theme: 'pink' })).status, 400);
    assert.equal((await client.patch('/auth/me', { passwordHash: 'x' })).status, 400);
  });

  test('changing the password signs out other devices only', async () => {
    const client = await newUser();
    const otherDevice = new Client();
    await otherDevice.login(client.email);

    const change = (currentPassword) =>
      client.post('/auth/password', {
        currentPassword,
        password: 'brand new pass',
        confirmPassword: 'brand new pass',
      });
    assert.equal((await change('wrong')).status, 400);
    assert.equal((await change(PASSWORD)).status, 200);

    assert.equal((await client.get('/auth/me')).status, 200);
    assert.equal((await otherDevice.get('/auth/me')).status, 401);
    assert.equal((await otherDevice.post('/auth/refresh')).status, 401);
    assert.equal((await new Client().login(client.email)).status, 401);
    assert.equal((await new Client().login(client.email, 'brand new pass')).status, 200);
  });

  test('repeated failed logins are rate limited', async () => {
    const client = new Client(await startServer({ authLimit: 2 }));
    assert.equal((await client.login('no@example.com')).status, 401);
    assert.equal((await client.login('no@example.com')).status, 401);
    const limited = await client.login('no@example.com');
    assert.equal(limited.status, 429);
    assert.ok(limited.body.error.message);
  });

  test('production cookies are Secure', async () => {
    const { email } = await newUser();
    const client = new Client(await startServer({ production: true }));
    assert.match((await client.login(email)).setCookie, /Secure/);
  });
});

describe('tasks', () => {
  test('create, read, update and delete', async () => {
    const client = await newUser();
    const created = await client.post('/tasks', { title: '  Buy milk  ' });
    assert.equal(created.status, 201);
    const { id, createdAt, updatedAt, ...rest } = created.body;
    assert.match(id, /^[0-9a-f]{24}$/);
    assert.ok(createdAt && updatedAt);
    assert.deepEqual(rest, {
      title: 'Buy milk',
      description: '',
      isCompleted: false,
      dueDate: null,
      repeat: 'none',
      priority: 4,
      tags: [],
      projectId: null,
      checklist: [],
    });

    const changes = {
      title: 'Buy oat milk',
      description: 'Two cartons',
      isCompleted: true,
      dueDate: '2026-03-08',
      priority: 1,
      tags: ['Home', 'home', 'shop'],
      checklist: [{ text: 'Find list', isCompleted: true }, { text: 'Go' }],
    };
    const updated = await client.patch(`/tasks/${id}`, changes);
    assert.equal(updated.status, 200);
    const reloaded = await client.get(`/tasks/${id}`);
    assert.equal(reloaded.status, 200);
    assert.deepEqual(reloaded.body, updated.body);
    assert.equal(reloaded.body.dueDate, '2026-03-08');
    assert.deepEqual(reloaded.body.tags, ['home', 'shop']);
    assert.deepEqual(reloaded.body.checklist[1], { text: 'Go', isCompleted: false });

    // A partial update leaves the other fields alone.
    const partial = await client.patch(`/tasks/${id}`, { dueDate: null });
    assert.equal(partial.body.dueDate, null);
    assert.equal(partial.body.priority, 1);
    assert.equal(partial.body.checklist.length, 2);

    const removed = await client.delete(`/tasks/${id}`);
    assert.equal(removed.status, 204);
    assert.equal(removed.text, '');
    assert.equal((await client.get(`/tasks/${id}`)).status, 404);
    assert.equal((await client.patch(`/tasks/${id}`, { title: 'x' })).status, 404);
    assert.equal((await client.delete(`/tasks/${id}`)).status, 404);
  });

  test('create and update reject the same invalid input', async () => {
    const client = await newUser();
    const { id } = (await client.post('/tasks', { title: 'Original' })).body;
    const invalid = [
      { title: '   ' },
      { title: 'x'.repeat(101) },
      { title: 5 },
      { title: null },
      { isCompleted: 'true' },
      { isCompleted: null },
      { dueDate: '2026-02-30' },
      { dueDate: '08/03/2026' },
      { dueDate: '2026-03-08T00:00:00Z' },
      { dueDate: '0050-01-01' },
      { repeat: 'monthly' },
      { repeat: 'daily' }, // has no due date
      { priority: 5 },
      { priority: '1' },
      { tags: 'home' },
      { tags: [' '] },
      { checklist: [{ text: '' }] },
      { checklist: [{ text: 'a', isCompleted: 1 }] },
      { projectId: 'nope' },
      { projectId: MISSING_ID },
      { owner: MISSING_ID },
      { _id: MISSING_ID },
      { createdAt: '2020-01-01' },
    ];
    for (const body of invalid) {
      const label = JSON.stringify(body).slice(0, 60);
      const create = await client.post('/tasks', { title: 'ok', ...body });
      assert.equal(create.status, 400, `POST ${label}`);
      assert.ok(Object.keys(create.body.error.fields).length, `POST ${label} names the field`);
      assert.equal((await client.patch(`/tasks/${id}`, body)).status, 400, `PATCH ${label}`);
    }
    assert.equal((await client.post('/tasks', {})).status, 400);
    assert.equal((await client.patch(`/tasks/${id}`, {})).status, 400);
    assert.equal((await client.patch(`/tasks/${id}`)).status, 400);
    assert.equal((await client.post('/tasks', [])).status, 400);

    const malformed = await client.post('/tasks', '{"title":');
    assert.equal(malformed.status, 400);
    assert.doesNotMatch(malformed.text, /SyntaxError|node_modules/);

    assert.equal((await client.get('/tasks/123')).status, 400);
    assert.equal((await client.patch('/tasks/123', { title: 'x' })).status, 400);
    assert.equal((await client.delete('/tasks/123')).status, 400);

    const list = await client.get('/tasks');
    assert.deepEqual(titles(list), ['Original']);
  });

  test('completion filter keeps the counters of the whole view', async () => {
    const client = await newUser();
    await client.post('/tasks', { title: 'open 1' });
    await client.post('/tasks', { title: 'open 2' });
    await client.post('/tasks', { title: 'done', isCompleted: true });

    const all = await client.get('/tasks');
    const done = await client.get('/tasks?completed=true');
    const open = await client.get('/tasks?completed=false');
    assert.equal(all.body.tasks.length, 3);
    assert.deepEqual(titles(done), ['done']);
    assert.deepEqual(titles(open), ['open 2', 'open 1']);
    for (const response of [all, done, open]) {
      assert.deepEqual(response.body.counts, { total: 3, pending: 2, completed: 1 });
    }
  });

  test('views follow the date the client calls today, across midnight', async () => {
    const client = await newUser();
    const project = (await client.post('/projects', { name: 'P' })).body;
    await client.post('/tasks', { title: 'jan 31', dueDate: '2026-01-31', projectId: project.id });
    await client.post('/tasks', { title: 'jan 31 done', dueDate: '2026-01-31', isCompleted: true });
    await client.post('/tasks', { title: 'feb 1', dueDate: '2026-02-01' });
    await client.post('/tasks', { title: 'no date' });

    const view = async (name, today) =>
      titles(await client.get(`/tasks?view=${name}&today=${today}`)).sort();

    // 23:59 on 31 January
    assert.deepEqual(await view('today', '2026-01-31'), ['jan 31', 'jan 31 done']);
    assert.deepEqual(await view('overdue', '2026-01-31'), []);
    assert.deepEqual(await view('upcoming', '2026-01-31'), ['feb 1']);
    // 00:00 on 1 February
    assert.deepEqual(await view('today', '2026-02-01'), ['feb 1']);
    assert.deepEqual(await view('overdue', '2026-02-01'), ['jan 31']);
    assert.deepEqual(await view('upcoming', '2026-02-01'), []);

    assert.deepEqual(await view('inbox', '2026-02-01'), ['feb 1', 'jan 31 done', 'no date']);
  });

  test('search and sorting', async () => {
    const client = await newUser();
    await client.post('/tasks', { title: 'Alpha (1)', priority: 3, dueDate: '2026-05-02' });
    await client.post('/tasks', { title: 'Beta', description: 'mentions ALPHA', priority: 1 });
    await client.post('/tasks', { title: 'Gamma', priority: 2, dueDate: '2026-05-01' });

    assert.deepEqual(titles(await client.get('/tasks?q=alpha')), ['Beta', 'Alpha (1)']);
    assert.deepEqual(titles(await client.get('/tasks?q=(1)')), ['Alpha (1)']);
    assert.deepEqual(titles(await client.get('/tasks?q=.*')), []);
    assert.deepEqual(titles(await client.get('/tasks?sort=dueDate')), ['Gamma', 'Alpha (1)', 'Beta']);
    assert.deepEqual(titles(await client.get('/tasks?sort=priority')), ['Beta', 'Gamma', 'Alpha (1)']);
    assert.deepEqual(titles(await client.get('/tasks?sort=createdAt')), ['Gamma', 'Beta', 'Alpha (1)']);
  });

  test('invalid query strings are rejected', async () => {
    const client = await newUser();
    for (const query of [
      'completed=yes',
      'completed=true&completed=false',
      'view=nope',
      'view=today',
      'view=today&today=2026-13-01',
      'sort=title',
      'projectId=123',
      'unknown=1',
      'q[$ne]=1',
    ]) {
      assert.equal((await client.get(`/tasks?${query}`)).status, 400, query);
    }
  });

  test('bulk actions apply to all selected tasks or none', async () => {
    const client = await newUser();
    const stranger = await newUser();
    const ids = [];
    for (const title of ['a', 'b', 'c']) ids.push((await client.post('/tasks', { title })).body.id);
    const foreign = (await stranger.post('/tasks', { title: 'private' })).body.id;

    const complete = await client.post('/tasks/bulk', {
      action: 'complete',
      ids: [ids[0], ids[1], ids[0]],
    });
    assert.equal(complete.status, 200);
    assert.deepEqual(complete.body, { affected: 2 });
    assert.equal((await client.get('/tasks')).body.counts.completed, 2);

    for (const action of ['complete', 'reopen', 'delete']) {
      const mixed = await client.post('/tasks/bulk', { action, ids: [...ids, foreign] });
      assert.equal(mixed.status, 404);
    }
    assert.deepEqual((await client.get('/tasks')).body.counts, { total: 3, pending: 1, completed: 2 });
    assert.equal((await stranger.get(`/tasks/${foreign}`)).body.isCompleted, false);

    await client.post('/tasks/bulk', { action: 'reopen', ids });
    assert.equal((await client.get('/tasks')).body.counts.pending, 3);
    await client.post('/tasks/bulk', { action: 'delete', ids });
    assert.equal((await client.get('/tasks')).body.counts.total, 0);

    assert.equal((await client.post('/tasks/bulk', { action: 'delete', ids: [] })).status, 400);
    assert.equal((await client.post('/tasks/bulk', { action: 'drop', ids })).status, 400);
    assert.equal((await client.post('/tasks/bulk', { action: 'delete', ids: ['x'] })).status, 400);
  });
});

test('completing a repeating task creates exactly one next occurrence', async () => {
  const client = await newUser();
  const daily = (
    await client.post('/tasks', {
      title: 'Daily',
      dueDate: '2026-12-31',
      repeat: 'daily',
      checklist: [{ text: 'step', isCompleted: true }],
    })
  ).body;
  const complete = () => client.patch(`/tasks/${daily.id}`, { isCompleted: true });
  const pending = async () => (await client.get('/tasks?completed=false')).body.tasks;

  // Twice at once, again later, and again after reopening.
  const responses = await Promise.all([complete(), complete(), complete()]);
  assert.deepEqual(responses.map(({ status }) => status), [200, 200, 200]);
  await complete();
  await client.patch(`/tasks/${daily.id}`, { isCompleted: false });
  await complete();

  const [next, ...others] = await pending();
  assert.equal(others.length, 0);
  assert.equal(next.dueDate, '2027-01-01');
  assert.equal(next.repeat, 'daily');
  assert.deepEqual(next.checklist, [{ text: 'step', isCompleted: false }]);

  // Deleting the next occurrence ends the series, even if the old task is saved again.
  await client.delete(`/tasks/${next.id}`);
  await complete();
  assert.equal((await pending()).length, 0);

  const weekly = (await client.post('/tasks', { title: 'W', dueDate: '2026-02-25', repeat: 'weekly' })).body;
  assert.equal((await client.patch(`/tasks/${weekly.id}`, { dueDate: null })).status, 400);
  const bulk = { action: 'complete', ids: [weekly.id] };
  await Promise.all([client.post('/tasks/bulk', bulk), client.post('/tasks/bulk', bulk)]);
  assert.deepEqual((await pending()).map((task) => task.dueDate), ['2026-03-04']);
});

describe('projects', () => {
  test('create, rename, recolor, filter, and delete into the Inbox', async () => {
    const client = await newUser();
    const created = await client.post('/projects', { name: ' Work ', color: '#ff0000' });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Work');
    const { id } = created.body;

    const updated = await client.patch(`/projects/${id}`, { name: 'Study', color: '#00ff00' });
    assert.equal(updated.status, 200);
    assert.deepEqual((await client.get('/projects')).body, [updated.body]);

    const task = (await client.post('/tasks', { title: 'in project', projectId: id })).body;
    await client.post('/tasks', { title: 'in inbox' });
    assert.deepEqual(titles(await client.get(`/tasks?projectId=${id}`)), ['in project']);
    assert.deepEqual(titles(await client.get('/tasks?view=inbox')), ['in inbox']);

    assert.equal((await client.delete(`/projects/${id}`)).status, 204);
    assert.equal((await client.get(`/tasks/${task.id}`)).body.projectId, null);
    assert.equal((await client.get('/tasks?view=inbox')).body.counts.total, 2);
    assert.equal((await client.get(`/tasks?projectId=${id}`)).status, 404);
    assert.equal((await client.delete(`/projects/${id}`)).status, 404);
  });

  test('invalid projects are rejected', async () => {
    const client = await newUser();
    const { id } = (await client.post('/projects', { name: 'ok' })).body;
    for (const body of [{ name: ' ' }, { color: 'red' }, { name: 'x', owner: MISSING_ID }]) {
      assert.equal((await client.post('/projects', { name: 'ok', ...body })).status, 400);
      assert.equal((await client.patch(`/projects/${id}`, body)).status, 400);
    }
    assert.equal((await client.patch(`/projects/${id}`, {})).status, 400);
    assert.equal((await client.delete('/projects/123')).status, 400);
  });
});

test("another account's tasks and projects look missing", async () => {
  const owner = await newUser();
  const stranger = await newUser();
  const project = (await owner.post('/projects', { name: 'Secret' })).body;
  const task = (await owner.post('/tasks', { title: 'Secret', projectId: project.id })).body;

  assert.equal((await stranger.get(`/tasks/${task.id}`)).status, 404);
  assert.equal((await stranger.patch(`/tasks/${task.id}`, { title: 'x' })).status, 404);
  assert.equal((await stranger.delete(`/tasks/${task.id}`)).status, 404);
  assert.equal((await stranger.patch(`/projects/${project.id}`, { name: 'x' })).status, 404);
  assert.equal((await stranger.delete(`/projects/${project.id}`)).status, 404);
  assert.equal((await stranger.get(`/tasks?projectId=${project.id}`)).status, 404);
  assert.equal((await stranger.post('/tasks', { title: 'x', projectId: project.id })).status, 400);
  assert.deepEqual((await stranger.get('/projects')).body, []);
  assert.equal((await stranger.get('/tasks?q=secret')).body.counts.total, 0);

  assert.deepEqual((await owner.get(`/tasks/${task.id}`)).body, task);
});

test('unknown API routes and unexpected failures return safe JSON', async (t) => {
  const client = await newUser();
  assert.equal((await client.get('/nope')).status, 404);

  t.mock.method(console, 'error', () => {});
  t.mock.method(mongoose.Model, 'findOne', () => {
    throw new Error('secret detail');
  });
  const failed = await client.get(`/tasks/${MISSING_ID}`);
  assert.equal(failed.status, 500);
  assert.doesNotMatch(failed.text, /secret detail|stack|\.js/);
});

test('data and logins survive reopening the database connection', async () => {
  const client = await newUser('Persistent');
  const project = (await client.post('/projects', { name: 'Kept' })).body;
  const task = (
    await client.post('/tasks', {
      title: 'Still here',
      dueDate: '2026-12-31',
      projectId: project.id,
      checklist: [{ text: 'step', isCompleted: true }],
    })
  ).body;

  await mongoose.disconnect();
  assert.equal(mongoose.connection.readyState, 0);
  client.url = await startServer(); // reconnects to the same database

  assert.equal((await client.get('/auth/me')).body.user.name, 'Persistent');
  assert.deepEqual((await client.get(`/tasks/${task.id}`)).body, task);
  assert.deepEqual((await client.get('/projects')).body, [project]);
});
