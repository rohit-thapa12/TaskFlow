import mongoose from 'mongoose';
import { publicJson } from './publicJson.js';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 50 },
    email: { type: String, required: true, unique: true, trim: true, lowercase: true },
    passwordHash: { type: String, required: true, select: false },
    theme: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
    // Increased on password change, which makes every older token invalid.
    sessionVersion: { type: Number, default: 0 },
  },
  { timestamps: true, toJSON: publicJson },
);

export const User = mongoose.model('User', userSchema);
