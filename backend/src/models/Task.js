import mongoose from 'mongoose';
import { publicJson } from './publicJson.js';

// _id (an ObjectId) is generated automatically by Mongoose.
const taskSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 5000, default: '' },
    isCompleted: { type: Boolean, default: false },
    // A calendar day, not a moment in time. Stored as "YYYY-MM-DD" so no
    // timezone conversion can shift it, and text order equals date order.
    dueDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/, default: null },
    repeat: { type: String, enum: ['none', 'daily', 'weekly'], default: 'none' },
    // Set on the next occurrence: the task whose completion created it.
    recurredFrom: { type: mongoose.ObjectId, ref: 'Task' },
    // Set on a completed occurrence once its successor exists.
    hasRecurred: { type: Boolean },
    // 1 = high, 2 = medium, 3 = low, 4 = none
    priority: { type: Number, enum: [1, 2, 3, 4], default: 4 },
    tags: [String],
    // null means the task is in the Inbox.
    projectId: { type: mongoose.ObjectId, ref: 'Project', default: null },
    checklist: [
      {
        _id: false,
        text: { type: String, required: true, trim: true, maxlength: 200 },
        isCompleted: { type: Boolean, default: false },
      },
    ],
  },
  { timestamps: true, toJSON: publicJson },
);

taskSchema.index({ owner: 1, projectId: 1 });
// One occurrence can have only one successor, even if it is completed twice at once.
taskSchema.index(
  { recurredFrom: 1 },
  { unique: true, partialFilterExpression: { recurredFrom: { $exists: true } } },
);

export const Task = mongoose.model('Task', taskSchema);
