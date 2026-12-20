import { addDays } from '../../../frontend/js/dates.js';
import { HttpError } from '../middleware/errors.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import {
  bulkBody,
  idParams,
  taskBody,
  taskQuery,
  taskUpdateBody,
  validate,
} from '../validation.js';

const notFound = () => new HttpError(404, 'Task not found');

// Every query includes the owner, so other users' tasks look like missing ones.
const ownTask = (req) => ({ _id: validate(idParams, req.params).id, owner: req.user.id });

const ownsProject = (req, projectId) => Project.exists({ _id: projectId, owner: req.user.id });

async function checkProject(req, projectId) {
  if (projectId && !(await ownsProject(req, projectId))) {
    const message = 'Choose one of your projects';
    throw new HttpError(400, message, { projectId: message });
  }
}

function checkRepeat({ repeat = 'none', dueDate }) {
  if (repeat !== 'none' && !dueDate) {
    const message = 'Repeating tasks need a due date';
    throw new HttpError(400, message, { dueDate: message });
  }
}

// Gives each completed repeating task that matches the filter its next occurrence.
async function createNextOccurrences(filter) {
  const completed = await Task.find({
    ...filter,
    isCompleted: true,
    repeat: { $in: ['daily', 'weekly'] },
    dueDate: { $ne: null },
    hasRecurred: { $ne: true },
  });
  for (const task of completed) {
    const { owner, title, description, priority, tags, projectId, repeat } = task;
    const dueDate = addDays(task.dueDate, repeat === 'daily' ? 1 : 7);
    if (dueDate.length > 10) continue; // past the year 9999
    try {
      await Task.create({
        ...{ owner, title, description, priority, tags, projectId, repeat, dueDate },
        checklist: task.checklist.map(({ text }) => ({ text })),
        recurredFrom: task._id,
      });
    } catch (err) {
      if (err.code !== 11000) throw err; // a simultaneous request created it first
    }
    await Task.updateOne({ _id: task._id }, { hasRecurred: true });
  }
}

function viewFilter(view, today) {
  if (view === 'inbox') return { projectId: null };
  if (view === 'today') return { dueDate: today };
  if (view === 'upcoming') return { dueDate: { $gt: today }, isCompleted: false };
  if (view === 'overdue') return { dueDate: { $lt: today }, isCompleted: false };
  return {};
}

// Tasks arrive newest first and Array.sort is stable, so ties stay newest first.
const comparators = {
  createdAt: () => 0,
  priority: (a, b) => a.priority - b.priority,
  // "9999" places tasks without a date last.
  dueDate: (a, b) => {
    const [first, second] = [a.dueDate ?? '9999-99', b.dueDate ?? '9999-99'];
    return first < second ? -1 : Number(first > second);
  },
};

// shortcut: returns every match, add pagination when users keep thousands of tasks
export async function listTasks(req, res) {
  const { completed, view, projectId, q, sort = 'createdAt', today } = validate(
    taskQuery,
    req.query,
  );

  const filters = [{ owner: req.user.id }, viewFilter(view, today)];
  if (projectId) {
    if (!(await ownsProject(req, projectId))) throw new HttpError(404, 'Project not found');
    filters.push({ projectId });
  }
  if (q) {
    const text = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    filters.push({ $or: [{ title: text }, { description: text }] });
  }

  // The status filter is applied after counting, so the counters always cover the whole view.
  const inView = await Task.find({ $and: filters }).sort({ createdAt: -1, _id: -1 });
  const completedCount = inView.filter((task) => task.isCompleted).length;
  const tasks = completed
    ? inView.filter((task) => task.isCompleted === (completed === 'true'))
    : inView;

  res.json({
    tasks: tasks.sort(comparators[sort]),
    counts: {
      total: inView.length,
      pending: inView.length - completedCount,
      completed: completedCount,
    },
  });
}

export async function createTask(req, res) {
  const body = validate(taskBody, req.body);
  checkRepeat(body);
  await checkProject(req, body.projectId);
  res.status(201).json(await Task.create({ ...body, owner: req.user.id }));
}

export async function getTask(req, res) {
  const task = await Task.findOne(ownTask(req));
  if (!task) throw notFound();
  res.json(task);
}

export async function updateTask(req, res) {
  const filter = ownTask(req);
  const changes = validate(taskUpdateBody, req.body);
  const current = await Task.findOne(filter).lean();
  if (!current) throw notFound();
  checkRepeat({ ...current, ...changes });
  await checkProject(req, changes.projectId);

  const task = await Task.findOneAndUpdate(filter, changes, {
    returnDocument: 'after',
    runValidators: true,
  });
  if (!task) throw notFound();
  if (changes.isCompleted) await createNextOccurrences(filter);
  res.json(task);
}

export async function deleteTask(req, res) {
  const { deletedCount } = await Task.deleteOne(ownTask(req));
  if (!deletedCount) throw notFound();
  res.status(204).end();
}

export async function bulkAction(req, res) {
  const { action, ids } = validate(bulkBody, req.body);
  const filter = { _id: { $in: ids }, owner: req.user.id };

  // All or nothing: one missing or foreign task rejects the whole request.
  if ((await Task.countDocuments(filter)) !== ids.length) {
    throw new HttpError(404, 'Some selected tasks no longer exist. Nothing was changed.');
  }

  if (action === 'delete') await Task.deleteMany(filter);
  else await Task.updateMany(filter, { isCompleted: action === 'complete' });
  if (action === 'complete') await createNextOccurrences(filter);
  res.json({ affected: ids.length });
}
