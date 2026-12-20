import { Router } from 'express';
import * as projects from '../controllers/projectController.js';
import { requireAuth } from '../middleware/auth.js';

export const projectRoutes = Router();

projectRoutes.use(requireAuth);
projectRoutes.get('/', projects.listProjects);
projectRoutes.post('/', projects.createProject);
projectRoutes.patch('/:id', projects.updateProject);
projectRoutes.delete('/:id', projects.deleteProject);
