import { Router } from 'express';
import * as tasks from '../controllers/taskController.js';
import { requireAuth } from '../middleware/auth.js';

export const taskRoutes = Router();

taskRoutes.use(requireAuth);
taskRoutes.get('/', tasks.listTasks);
taskRoutes.post('/', tasks.createTask);
taskRoutes.post('/bulk', tasks.bulkAction);
taskRoutes.get('/:id', tasks.getTask);
taskRoutes.patch('/:id', tasks.updateTask);
taskRoutes.delete('/:id', tasks.deleteTask);
