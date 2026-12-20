import { HttpError } from '../middleware/errors.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { idParams, projectBody, projectUpdateBody, validate } from '../validation.js';

const notFound = () => new HttpError(404, 'Project not found');

// Every query includes the owner, so other users' projects look like missing ones.
const ownProject = (req) => ({ _id: validate(idParams, req.params).id, owner: req.user.id });

export async function listProjects(req, res) {
  res.json(await Project.find({ owner: req.user.id }).sort('createdAt'));
}

export async function createProject(req, res) {
  const body = validate(projectBody, req.body);
  res.status(201).json(await Project.create({ ...body, owner: req.user.id }));
}

export async function updateProject(req, res) {
  const filter = ownProject(req);
  const project = await Project.findOneAndUpdate(filter, validate(projectUpdateBody, req.body), {
    returnDocument: 'after',
    runValidators: true,
  });
  if (!project) throw notFound();
  res.json(project);
}

export async function deleteProject(req, res) {
  const filter = ownProject(req);
  if (!(await Project.exists(filter))) throw notFound();
  // Move the tasks first: if this is interrupted, no task is left in a missing project.
  await Task.updateMany({ owner: req.user.id, projectId: filter._id }, { projectId: null });
  await Project.deleteOne(filter);
  res.status(204).end();
}
