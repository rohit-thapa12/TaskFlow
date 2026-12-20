import mongoose from 'mongoose';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { User } from '../models/User.js';

export async function connectDatabase(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Wait for the indexes: unique emails depend on them.
  await Promise.all([User.init(), Project.init(), Task.init()]);
  return mongoose.connection;
}
