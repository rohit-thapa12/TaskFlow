import mongoose from 'mongoose';
import { publicJson } from './publicJson.js';

const projectSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 50 },
    color: { type: String, default: '#4f6bed', match: /^#[0-9a-f]{6}$/i },
  },
  { timestamps: true, toJSON: publicJson },
);

export const Project = mongoose.model('Project', projectSchema);
